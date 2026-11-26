/* WOKWI UNIQUEMENT : trois patients SIMULES pour la centrale de surveillance (hopital.html).

   Une seule simulation Wokwi publie trois patients independants :

   | Patient | Lit  | Potentiometre FC | Potentiometre SpO2 | Bouton rythme | LED alarme |
   | p1      | 101  | GPIO34           | GPIO35             | GPIO13        | GPIO2      |
   | p2      | 102  | GPIO32           | GPIO36 (VP)        | GPIO12        | GPIO27     |
   | p3      | 103  | GPIO33           | GPIO39 (VN)        | GPIO14        | GPIO26     |

   - FC reglable de 30 a 200 bpm, SpO2 de 80 a 100 %.
   - Chaque appui sur le bouton change le rythme : normal -> fibrillation auriculaire
     -> extrasystoles -> normal.
   - Topic : MQTT_TOPIC + "/wokwi/p1" (puis p2, p3). Le 4e lit de la centrale est la
     vraie carte ESP32 + AD8232, qui publie toujours sur MQTT_TOPIC.
   - 20 points ECG a 100 Hz toutes les 200 ms par patient, en millivolts SIMULES.
     L'ECG est calcule mathematiquement : ce n'est pas une mesure.
*/
#include <Arduino.h>
#include <math.h>
#if __has_include("emqx_config.h")
#include "emqx_config.h"
#else
#include "../EMQX_Test/emqx_config.example.h"
#endif
#include "emqx_link.h"

constexpr unsigned PATIENTS = 3;
constexpr unsigned POINTS = 20;          // 20 points par message
constexpr uint32_t SAMPLE_MS = 10;       // 100 Hz
constexpr float DT = SAMPLE_MS / 1000.0f;
enum Rythme : uint8_t { NORMAL = 0, FIBRILLATION = 1, EXTRASYSTOLES = 2 };
const char* const RYTHMES[] = {"normal", "fa", "extrasystole"};

struct Patient {
  const char* id;
  uint8_t potBpm, potSpo2, button, led;
  int bpm, spo2;
  Rythme rythme;
  float sinceR, rrCurrent, rrNext, fibrillation, wander;
  bool pCurrent, pNext, lastButton;
  uint32_t beats, sequence, lastPress;
  float samples[POINTS];
  char topic[160];
};

Patient patients[PATIENTS] = {
  {"p1", 34, 35, 13, 2, 72, 97, NORMAL},
  {"p2", 32, 36, 12, 27, 72, 97, NORMAL},
  {"p3", 33, 39, 14, 26, 72, 97, NORMAL},
};

EmqxLink emqx;
uint32_t nextSampleMs = 0, frameStartMs = 0, lastInputs = 0, lastLog = 0, sent = 0, failed = 0;
unsigned filled = 0;

float gauss(float t, float center, float width, float amplitude) {
  const float d = (t - center) / width;
  return amplitude * expf(-0.5f * d * d);
}

// Un battement, en mV, en fonction du temps t (s) par rapport a son onde R.
// Duree du QRS fixe ; l'onde T s'eloigne quand le rythme ralentit (QT ~ racine de RR).
float battement(float t, float rr, bool ondeP) {
  if (t < -0.35f || t > 0.75f) return 0;
  float v = gauss(t, -0.028f, 0.008f, -0.10f)     // Q
          + gauss(t, 0.0f, 0.010f, 1.10f)          // R
          + gauss(t, 0.026f, 0.009f, -0.28f)       // S
          + gauss(t, 0.26f * sqrtf(rr), 0.045f, 0.32f);  // T
  if (ondeP) v += gauss(t, -0.16f, 0.024f, 0.14f);
  return v;
}

float prochainRR(Patient& p) {
  const float base = 60.0f / p.bpm;
  ++p.beats;
  if (p.rythme == FIBRILLATION) return base * (0.55f + random(0, 91) / 100.0f);  // irregulier
  if (p.rythme == EXTRASYSTOLES) {
    const unsigned k = p.beats % 5;
    if (k == 3) return base * 0.58f;   // battement premature
    if (k == 4) return base * 1.42f;   // pause compensatrice
  }
  return base * (1.0f + random(-15, 16) / 1000.0f);  // legere variabilite sinusale
}

float echantillon(Patient& p) {
  p.sinceR += DT;
  if (p.sinceR >= p.rrCurrent) {          // nouvelle onde R
    p.sinceR -= p.rrCurrent;
    p.rrCurrent = p.rrNext;
    p.pCurrent = p.pNext;
    p.rrNext = prochainRR(p);
    p.pNext = p.rythme != FIBRILLATION;
  }
  // Le battement courant et le debut du suivant (onde P) se chevauchent.
  float v = battement(p.sinceR, p.rrCurrent, p.pCurrent)
          + battement(p.sinceR - p.rrCurrent, p.rrNext, p.pNext);
  if (p.rythme == FIBRILLATION) {          // ondes f de la fibrillation auriculaire
    p.fibrillation += DT;
    v += 0.045f * sinf(2 * PI * 6.3f * p.fibrillation) + 0.025f * sinf(2 * PI * 8.9f * p.fibrillation + 1.3f);
  }
  p.wander += DT;
  v += 0.035f * sinf(2 * PI * 0.22f * p.wander) + random(-10, 11) / 1000.0f;  // ligne de base + bruit
  return v;
}

void lireCommandes() {
  for (Patient& p : patients) {
    p.bpm = map(analogRead(p.potBpm), 0, 4095, 30, 200);
    p.spo2 = map(analogRead(p.potSpo2), 0, 4095, 80, 100);
    const bool pressed = digitalRead(p.button) == LOW;
    if (pressed && !p.lastButton && millis() - p.lastPress > 300) {
      p.lastPress = millis();
      p.rythme = static_cast<Rythme>((p.rythme + 1) % 3);
      Serial.printf("Patient %s : rythme %s\n", p.id, RYTHMES[p.rythme]);
    }
    p.lastButton = pressed;
    const bool alarme = p.bpm < 50 || p.bpm > 120 || p.spo2 < 90 || p.rythme != NORMAL;
    digitalWrite(p.led, alarme ? HIGH : LOW);
  }
}

void publier(Patient& p) {
  char json[720];
  int used = snprintf(json, sizeof(json),
      "{\"kind\":\"ecg\",\"source\":\"wokwi\",\"simulation\":true,\"patient\":\"%s\","
      "\"session\":\"%s\",\"seq\":%lu,\"t0_ms\":%lu,\"dt_ms\":%lu,\"bpm\":%d,\"spo2\":%d,"
      "\"rythme\":\"%s\",\"ecg_unit\":\"mV\",\"ecg\":[",
      p.id, emqx.session, static_cast<unsigned long>(p.sequence++),
      static_cast<unsigned long>(frameStartMs), static_cast<unsigned long>(SAMPLE_MS),
      p.bpm, p.spo2, RYTHMES[p.rythme]);
  for (unsigned i = 0; i < POINTS && used > 0 && used < static_cast<int>(sizeof(json)); ++i)
    used += snprintf(json + used, sizeof(json) - used, "%s%.3f", i ? "," : "", p.samples[i]);
  if (used > 0 && used + 3 < static_cast<int>(sizeof(json))) {
    memcpy(json + used, "]}", 3);
    if (emqx.mqtt.publish(p.topic, json, false)) { ++sent; return; }
  }
  ++failed;
}

void setup() {
  Serial.begin(115200);
  analogReadResolution(12);
  randomSeed(esp_random());
  for (Patient& p : patients) {
    pinMode(p.potBpm, INPUT);
    pinMode(p.potSpo2, INPUT);
    pinMode(p.button, INPUT_PULLUP);
    pinMode(p.led, OUTPUT);
    snprintf(p.topic, sizeof(p.topic), "%s/wokwi/%s", EmqxConfig::MQTT_TOPIC, p.id);
    p.rythme = NORMAL;
    p.bpm = 72; p.spo2 = 97;
    p.rrCurrent = p.rrNext = 60.0f / p.bpm;
    p.sinceR = random(0, 100) / 100.0f * p.rrCurrent;   // patients non synchronises
    p.pCurrent = p.pNext = true;
    p.lastButton = false;
  }
  lireCommandes();
  emqx.begin("hopital-wokwi",
             EmqxConfig::MQTT_USERNAME,
             EmqxConfig::MQTT_PASSWORD);
  Serial.println("Centrale hopital : 3 patients SIMULES (Wokwi).");
  for (const Patient& p : patients) Serial.printf("  %s -> %s\n", p.id, p.topic);
  nextSampleMs = frameStartMs = millis();
}

void loop() {
  emqx.loop();
  const uint32_t now = millis();
  if (now - lastInputs >= 100) { lastInputs = now; lireCommandes(); }
  if (static_cast<int32_t>(now - nextSampleMs) > 1000) { nextSampleMs = now; filled = 0; }   // simulation ralentie : on repart
  while (static_cast<int32_t>(now - nextSampleMs) >= 0) {
    if (filled == 0) frameStartMs = nextSampleMs;
    for (Patient& p : patients) p.samples[filled] = echantillon(p);
    nextSampleMs += SAMPLE_MS;
    if (++filled == POINTS) {
      filled = 0;
      if (emqx.mqtt.connected()) for (Patient& p : patients) publier(p);
    }
  }
  if (now - lastLog >= 5000) {
    lastLog = now;
    Serial.printf("WiFi=%s MQTT=%s code=%d envois=%lu echecs=%lu | ",
                  EmqxLink::wifiStatusText(WiFi.status()), emqx.mqtt.connected() ? "OK" : "attente", emqx.mqtt.state(),
                  static_cast<unsigned long>(sent), static_cast<unsigned long>(failed));
    for (const Patient& p : patients) Serial.printf("%s %d bpm %d%% %s  ", p.id, p.bpm, p.spo2, RYTHMES[p.rythme]);
    Serial.println();
  }
  delay(1);
}
