# Badya University venue audit — The Missing Masterpiece

Research review: **12 December 2026**. This is a **desk review of public sources, not a physical inspection**. Nothing here certifies that a building is open on game day, that a lab is free of a class, or that a space may be filmed. The host's on-site walk-through overrides every row.

## What the stops use

The 18 stops are Badya University teaching and student-life spaces that appear in public material about the campus (opened September 2024, Badya City / west Cairo, seven schools). Each is a **meeting point from which the riddle asks players to look and perform** — no stop requires entering a restricted area, buying anything, or asking staff to participate.

| ID | Stop | Public evidence used | Host action before the event |
|---|---|---|---|
| 1 | Main Fountain — Campus Courtyard | Campus green spaces, lakes, walking paths | Confirm the fountain plaza is reachable and dry enough to pose near. Finale returns here. |
| 2 | School of Fine Arts — Studio Wing | Fine Arts is one of the seven schools | Use the **exterior/atrium only**. Studio doors stay closed; the workshop hub meets in the open courtyard beside this building. |
| 3 | School of Engineering — Workshop Hall | Engineering is one of the seven schools | Meet at the hall's public corridor, not inside a workshop. |
| 4 | School of Computer Science & Data Science | CS & Data Science school; 8 computer labs | Public corridor or lobby only. Never film inside an occupied lab. |
| 5 | School of Business Administration & Applied Economics | Business school | Lobby / notice-board area. |
| 6 | School of Physical Therapy | PT school; hydrotherapy pool, biomechanics lab | Corridor only. The dare is a freeze pose; no equipment. |
| 7 | School of Dentistry — Clinical Labs | Dentistry school; CAD CAM lab | **Outside clinical areas.** The dare is mimed; nothing is touched. |
| 8 | School of Medicine — Teaching Hospital | Teaching hospital (~70–80 beds, anatomy/biochem/micro/pathology/forensic labs) | Public entrance hall only. Absolutely no patient areas, and no filming of patients or staff. |
| 9 | The Badya Library — Reading Mezzanine | Per-school libraries + digital library | Whisper volume in the game copy; if the mezzanine is closed, use the lobby and still award the stop. |
| 10 | The Grand Auditorium — Main Stage | 650-seat auditorium | Foyer only unless a stage visit is arranged. |
| 11 | Muse Pods — Creative Reflection Nooks | Muse pods / relaxed lounge | Quiet-zone rules apply; keep the dare silent. |
| 12 | The Food Court — Indoor & Al Fresco Dining | Indoor + al-fresco seated restaurants, F&B pods | No purchases required. Keep tables free for real diners. |
| 13 | The Sports Complex — Futsal Court | Futsal, indoor gym, multipurpose court | Watch for scheduled training; use the sideline if the court is busy. |
| 14 | Padel & Tennis Courts — Outdoor Arena | Padel, tennis | Do not enter a court in play. Pose beside the fence if needed. |
| 15 | The Jogging Track — Open-Air Circuit | Outdoor workout area, jogging track | Stay off the running line; keep moving traffic clear. |
| 16 | The Sculpture Garden — Green Spaces | Green spaces, walking paths, artwork on campus | Do not touch or climb any artwork or plinth. |
| 17 | The Campus Store — Badya Merchandise | Merchandise store | Window/entrance only; no purchase needed. |
| 18 | The Prayer Rooms & Reflection Courtyard | Male/female prayer rooms | Shoes off rules apply at thresholds; the stop is the courtyard, and the dare is silent. **Do not film inside prayer spaces.** |

## Decisions baked into the content

1. **No commercial venue is a stop.** Unlike the original plaza hunt, every stop is a campus space, so no business listing can go stale and no purchase is implied.
2. **Nothing requires a lab, clinic, gym or prayer room to be entered.** Each stop's riddle asks players to find the *place* and perform in the public space in front of it; the host guide repeats this for stops 2, 3, 4, 6, 7, 8, 17 and 18.
3. **Faculty naming is generic.** Riddles use school names ("the school where craft meets care") rather than individual staff, so a room change does not invalidate a clue — the host can award the stop at the equivalent safe spot.
4. **Safety word `MOSAIC`** and a seated/no-contact alternative for every dare, mission and workshop card are in the generated host guide.

## Things a host should confirm in person

- Which entrances are open during the event window (the campus is large; a locked side door can add ten minutes to a route).
- Whether the fountain courtyard, auditorium foyer and food court allow a group of this size at that hour.
- Where phones have signal — the game needs a connection to sync, and videos should be uploaded on campus Wi-Fi or mobile data.
- Nearest accessible toilet and prayer-room washing facilities for each act.
- A single meeting point for the workshop that does not block a corridor.

## What this document is not

It is not proof of partnership, booking or permission. If the university asks you to change a stop, change the **location copy** in `game.html`, run `node scripts/update-route-contract.cjs` (it is a deliberate, reviewed change), regenerate the guide with `node scripts/generate-guide.cjs`, and run `npm run check`. Letters, tiers and route permutations do not need to change.
