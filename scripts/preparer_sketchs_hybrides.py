"""Prepare trois sketches Arduino autonomes, avec la configuration locale privee.

Les dossiers *_Pret sont ignores par Git. Aucun identifiant n'est affiche.
"""
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]


def header(path):
    return re.sub(r"(?m)^#pragma once\s*\n", "", path.read_text(encoding="utf-8-sig"))


def prepare(folder, config, hardware):
    name = folder + "_Pret"
    source = (ROOT / "arduino" / folder / (folder + ".ino")).read_text(encoding="utf-8-sig")
    source, count = re.subn(r'#if __has_include\("emqx_config\.h"\).*?#endif',
                            lambda match: config, source, count=1, flags=re.S)
    if count != 1:
        raise ValueError("Bloc de configuration introuvable : " + folder)
    link = header(ROOT / "arduino/EMQX_Hybride/emqx_link.h")
    source = source.replace('#include "emqx_link.h"', link)
    source = source.replace('#include "../EMQX_Hybride/emqx_link.h"', link)
    if hardware:
        source = source.replace('#include "ecg_filter.h"', header(ROOT / "arduino/EMQX_Hybride/ecg_filter.h"))
        bpm = header(ROOT / "arduino/EMQX_Hybride/bpm_estimator.h").replace('#include "ecg_filter.h"', '')
        source = source.replace('#include "bpm_estimator.h"', bpm)
    if re.search(r'#include\s*"', source):
        raise ValueError("Include local restant dans le sketch autonome")
    target = ROOT / "arduino" / name / (name + ".ino")
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(source, encoding="utf-8")
    print("Sketch autonome prepare : " + str(target.relative_to(ROOT)))


def main():
    config_path = ROOT / "arduino/EMQX_Test/emqx_config.h"
    config = header(config_path)
    if "-----BEGIN CERTIFICATE-----" not in config or "-----END CERTIFICATE-----" not in config:
        raise ValueError("Certificat CA absent de la configuration locale")
    for folder in ["EMQX_Hybride", "Wokwi_SpO2_EMQX", "Wokwi_Hopital_EMQX"]:
        (ROOT / "arduino" / folder / "emqx_config.h").write_text(config, encoding="utf-8")
    prepare("EMQX_Hybride", config, hardware=True)
    # Le vrai mot de passe Wi-Fi n'est pas necessaire dans le sketch Wokwi.
    simulator_config = re.sub(r'(\bWIFI_(?:SSID|PASSWORD)\[\]\s*=\s*)"(?:\\.|[^"\\])*"',
                              lambda match: match.group(1) + '""', config)
    prepare("Wokwi_SpO2_EMQX", simulator_config, hardware=False)
    prepare("Wokwi_Hopital_EMQX", simulator_config, hardware=False)


if __name__ == "__main__":
    main()
