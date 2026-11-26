#pragma once

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <time.h>
#include <cstring>
#include "emqx_config.h"

struct EmqxLink {
  WiFiClientSecure secureClient;
  PubSubClient mqtt;
  char session[24];
  uint32_t lastReconnectAttempt = 0;
  uint32_t lastWifiAttempt = 0;
  uint32_t lastTimeLog = 0;
  int lastWifiStatus = -1;
  bool timeRequested = false;
  bool timeAnnounced = false;

  EmqxLink() : mqtt(secureClient) {}

  void begin(const char* clientPrefix, const char*, const char*) {
    snprintf(session, sizeof(session), "%s-%06llX", clientPrefix,
             static_cast<unsigned long long>(esp_random()));

    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    WiFi.setSleep(false);
    const bool wokwi = std::strcmp(EmqxConfig::WIFI_SSID, "Wokwi-GUEST") == 0;
    Serial.printf("[WiFi] Connexion a %s (canal %d)\n", EmqxConfig::WIFI_SSID, wokwi ? 6 : 0);
    WiFi.begin(EmqxConfig::WIFI_SSID, EmqxConfig::WIFI_PASSWORD, wokwi ? 6 : 0);
    lastWifiAttempt = millis();

    if (EmqxConfig::CA_CERT[0]) {
      secureClient.setCACert(EmqxConfig::CA_CERT);
    } else {
      secureClient.setInsecure();
    }
    mqtt.setServer(EmqxConfig::MQTT_HOST, EmqxConfig::MQTT_PORT);
    mqtt.setBufferSize(2048);
    mqtt.setSocketTimeout(10);
    secureClient.setHandshakeTimeout(10);
    secureClient.setTimeout(10);
  }

  static const char* wifiStatusText(int status) {
    switch (status) {
      case WL_CONNECTED: return "connecte";
      case WL_NO_SSID_AVAIL: return "reseau introuvable";
      case WL_CONNECT_FAILED: return "connexion refusee";
      case WL_CONNECTION_LOST: return "connexion perdue";
      case WL_DISCONNECTED: return "deconnecte";
      default: return "connexion en cours";
    }
  }

  static const char* mqttStatusText(int state) {
    switch (state) {
      case MQTT_CONNECTION_TIMEOUT: return "delai de reponse depasse";
      case MQTT_CONNECTION_LOST: return "connexion perdue";
      case MQTT_CONNECT_FAILED: return "echec DNS, TCP ou TLS";
      case MQTT_CONNECT_BAD_PROTOCOL: return "protocole refuse";
      case MQTT_CONNECT_BAD_CLIENT_ID: return "identifiant client refuse";
      case MQTT_CONNECT_UNAVAILABLE: return "serveur indisponible";
      case MQTT_CONNECT_BAD_CREDENTIALS: return "identifiants MQTT refuses";
      case MQTT_CONNECT_UNAUTHORIZED: return "acces MQTT non autorise";
      default: return "deconnecte";
    }
  }

  bool clockReady() const {
    // Une date valide est necessaire a la verification du certificat serveur.
    return !EmqxConfig::CA_CERT[0] || time(nullptr) >= 1704067200; // 2024-01-01 UTC
  }

  void reconnect() {
    if (mqtt.connected()) return;
    if (WiFi.status() != WL_CONNECTED) return;
    if (!clockReady()) return;

    Serial.printf("[MQTT] Connexion a %s:%u...\n", EmqxConfig::MQTT_HOST, EmqxConfig::MQTT_PORT);
    const bool connected = mqtt.connect(session,
                 EmqxConfig::MQTT_USERNAME[0] ? EmqxConfig::MQTT_USERNAME : nullptr,
                 EmqxConfig::MQTT_PASSWORD[0] ? EmqxConfig::MQTT_PASSWORD : nullptr);
    if (connected) {
      Serial.println("[MQTT] Connecte : publication des trois patients active.");
    } else {
      const int state = mqtt.state();
      Serial.printf("[MQTT] Echec code=%d : %s\n", state, mqttStatusText(state));
      if (state == MQTT_CONNECT_FAILED) {
        char error[160] = {};
        const int tlsError = secureClient.lastError(error, sizeof(error));
        if (tlsError) Serial.printf("[TLS] code=%d : %s\n", tlsError, error);
      }
    }
  }

  void loop() {
    const uint32_t now = millis();
    const int wifiStatus = WiFi.status();
    if (wifiStatus != lastWifiStatus) {
      if (lastWifiStatus == WL_CONNECTED && wifiStatus != WL_CONNECTED) secureClient.stop();
      lastWifiStatus = wifiStatus;
      Serial.printf("[WiFi] %s (code=%d)\n", wifiStatusText(wifiStatus), wifiStatus);
      if (wifiStatus == WL_CONNECTED) {
        Serial.printf("[WiFi] IP=%s\n", WiFi.localIP().toString().c_str());
      }
    }
    if (wifiStatus != WL_CONNECTED) {
      if (now - lastWifiAttempt >= 15000) {
        lastWifiAttempt = now;
        Serial.println("[WiFi] Nouvelle tentative. Si le blocage persiste, verifier la passerelle reseau Wokwi.");
        WiFi.reconnect();
      }
      return;
    }

    if (!clockReady()) {
      if (!timeRequested) {
        timeRequested = true;
        lastTimeLog = now;
        Serial.println("[Heure] Synchronisation NTP avant la connexion TLS...");
        configTime(0, 0, "pool.ntp.org", "time.google.com", "time.cloudflare.com");
      } else if (now - lastTimeLog >= 10000) {
        lastTimeLog = now;
        Serial.println("[Heure] NTP en attente : verifier l'acces Internet de la passerelle Wokwi (UDP 123).");
      }
      return;
    }
    if (!timeAnnounced && EmqxConfig::CA_CERT[0]) {
      timeAnnounced = true;
      Serial.println("[Heure] Horloge prete pour TLS.");
    }

    if (mqtt.connected()) {
      mqtt.loop();
      return;
    }

    if (now - lastReconnectAttempt >= 5000) {
      lastReconnectAttempt = now;
      reconnect();
    }
  }
};
