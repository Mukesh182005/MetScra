# Security Policy

## Supported Versions

MetScar is actively maintained on the `main` branch (`0.1.x`). Security fixes are applied to `main`.

| Version | Supported |
| --- | --- |
| `0.1.x` (`main`) | Yes |

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Use **GitHub Private Vulnerability Reporting** on this repository (`Security` tab -> `Report a vulnerability`) when enabled by the repository owner. If private vulnerability reporting is not yet enabled, open a brief non-sensitive inquiry asking the maintainer to enable GitHub Private Vulnerability Reporting before sharing exploit details.

### What to Include in a Report

To help reproduce and fix the issue quickly, please include:

- **Affected area**: format parser (`JPEG`, `PNG`, `PDF`, `DOCX`, audio, video, text), `03 Scraper`, `04 Tools` / AI audit, `metscar-cli`, WASM worker bridge, or `_headers` CSP configuration.
- **Minimal synthetic proof-of-concept**: use generated or synthetic test inputs only (never include real personal files, private keys, or sensitive documents).
- **Expected vs. actual behavior**: for example, a false `PASS`, panic/hang/OOM on a crafted file, XSS or unsafe URL rendering, CSP violation, or CLI path-escape/overwrite issue.
- **Environment**: MetScar commit SHA or version (`metscar-cli --version`), browser + OS version (for web issues), and reproduction steps.

## Scope Notes

- **In scope**: parser panics, resource exhaustion / decompression bombs, metadata surviving cleaning while reporting `PASS`, unexpected network requests or exfiltration, XSS / unsafe URL / filename injection, CSP bypasses, and CLI local-file overwrite or directory escape.
- **Out of scope**: visible or audible content inside user files (faces, text, pixel/acoustic watermarks, sensor PRNU), copies already uploaded to external services, and heuristic precision of the offline AI-writing signal detector.
