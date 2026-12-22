# HackFusion — Breach Investigation Lab (ShopNova)

Deakin Research and Technology Club, powered by DGCS.

Teams of Business Analytics and Cyber Security students investigate a fictional breach at ShopNova, an online retailer. The BA side works on transaction, login and customer data. The Cyber side works on a packet capture, server log and password hashes. Teams then combine findings into one report.

## Structure

| Folder | Contents |
|---|---|
| `event-details/` | Student platform brief (format, rules, flow) |
| `challenges/` | Cyber task sheet and the participant data packs (`cyber/`, `analytics/`) |
| `code/` | Event web platform: student site, admin console, hint desk, penalties |
| `certificates/` | Certificate content |
| `marketing/` | Participant briefing deck, poster, registration header |

## Not included

The automated marking engine, answer key, marking matrix and organiser files are held by the organising team and are not part of this repository.

## Run the platform

```
cd code
pip install -r requirements.txt
copy .env.example .env   # fill in your own values
python start.py
```
Keys and passwords live only in `.env`, which is git-ignored.
