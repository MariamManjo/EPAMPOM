# EPAM Inside — Venue Asset Slots

Place your Tbilisi venue assets directly in this folder (`public/assets/`). The app checks `/api/assets-status` on startup and automatically switches from the labeled development scene to your real venue assets:

1. **3D Entrance Model (Priority 1)**
   - `epam-entrance.glb` — Loaded via Three.js `GLTFLoader`. Name the swinging door mesh or pivot node `Door`, `EntranceDoor`, or `door` so the hinge animation rotates it cleanly on entry.

2. **Photo-Based Opening (Priority 2, when no `.glb` is present)**
   - `exterior.jpg` (or `.png` / `.webp`) — Street/courtyard view facing the real EPAM Tbilisi entrance door.
   - `open-door.jpg` (or `.png` / `.webp`) — View with the entrance door swung open into the threshold.
   - `lobby.jpg` (or `.png` / `.webp`) — Interior lobby photograph shown as the camera completes entry.
   - `signage.jpg` (optional, or `.png` / `.webp`) — Venue signage / material reference applied to interior lobby plaques.

When none of these files are present, the app renders a clearly labeled **Development Scene** with architectural placeholder geometry and never presents a generated building as a photograph of EPAM.
