# EPAM Inside

A playable first-person 3D voice-first quiz game designed for three presenters at an EPAM Tbilisi event.

## Local Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Start the development server (Express + WebSockets + Vite on port 3000):
   ```bash
   npm run dev
   ```
3. Build for production and start:
   ```bash
   npm run build
   npm start
   ```

## Venue Asset Slots (`public/assets/`)

By default, with no venue assets attached, the app renders a clearly labeled **Development Scene**. Drop your real venue files into `public/assets/` to activate them automatically:

- `public/assets/epam-entrance.glb` — 3D entrance model (name the hinged door mesh `Door`, `EntranceDoor`, or `door` to animate its swing).
- `public/assets/exterior.jpg` (or `.png` / `.webp`) — Street/courtyard view facing the entrance door.
- `public/assets/open-door.jpg` (or `.png` / `.webp`) — View with the entrance door open.
- `public/assets/lobby.jpg` (or `.png` / `.webp`) — Interior lobby photograph shown on entry.
- `public/assets/signage.jpg` (or `.png` / `.webp`) — Venue signage / material plate in the lobby.

## Controls & Three-Person Demo

- **Opening**: Press **Enter with sound** (unlocks Web Audio + Speech Synthesis and begins the door-swing walkthrough) or **Play quietly**.
- **Movement**: `WASD` or Arrow keys (`Q`/`E` or drag to look), touch thumbstick on mobile, or **Guide me** to walk automatically to the active checkpoint door.
- **Voice Host & Fallback**: Host reads every checkpoint and all 4 options automatically. Answer by voice (`1–4`, ordinals, or option names like `"C sharp"`, `"A B A P"`, `"sequel"`, `"Java script"`) or via the large **1–4** buttons / keyboard keys `1–4` + `Enter` (`Confirm`) / `Esc` (`Change`).
- **3-Person Invite**: Open **Team radio** in the top-right corner to copy the shared `?room=...` invite link, open your team radio mic, and toggle **Host audio on this device** in **Sound** so only the projector laptop narrates aloud.
