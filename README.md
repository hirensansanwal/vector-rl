# VECTOR // RL

**Multi-Agent Twin-Critic (TD3-Lite) Continuous Actor-Critic & 2D Dynamic Bicycle Drift Telemetry Lab**

`VECTOR // RL` is a zero-dependency, 100% browser-native Reinforcement Learning simulation and F1 Pit-Wall telemetry cockpit. Eight autonomous vehicles share a flat `Float32Array` Replay Buffer and train a continuous Actor-Critic policy from random initialization in real time—complete with 9-beam parametric LiDAR raycasting, 2D Dynamic Bicycle slip-angle drift physics, a freehand non-self-intersecting Track Pen, and live Critic $Q(s,a)$ & neural synapse inspection.

---

## Key Engineering Highlights (Zero ML Libraries)

- **Pure TypeScript `Float32Array` Neural Engine (`src/engine/mlp.ts`, `src/engine/td3.ts`)**
  - **Actor $\mu_\phi(s) \to (\text{steer} \in [-1, 1],\, \text{throttle} \in [0, 1])$**: `12 → 24 → 16 → 2` (`tanh` hidden/output, Xavier init with `[-3e-3, 3e-3]` final-layer init to prevent initial saturation).
  - **Twin Critics $Q_{\theta_1}(s,a), Q_{\theta_2}(s,a)$**: `14 → 32 → 24 → 1` (`tanh` hidden, linear output).
  - **TD3-Lite Updates**: Clipped Double-Q Bellman targets with target policy smoothing, Huber loss ($\delta = 5.0$), analytical input-action Jacobian $\nabla_a Q_{\theta_1}(s,a)$, Adam optimizer with global $L_2$ gradient norm clipping (`1.0`), delayed policy updates (`policyDelay = 2`), and Polyak target averaging ($\tau = 0.005$).
  - **Zero-GC Ring-Buffer Experience Replay**: `16,384` transitions stored in contiguous `Float32Array` buffers.

- **2D Dynamic Bicycle Drift Physics (`src/engine/physics.ts`)**
  - Separates heading $\theta$ from body-frame velocities $(v_x, v_y)$ and yaw rate $\omega$:
    $$\alpha_f = \text{atan2}(v_y + L_f\omega, |v_x| + \epsilon) - \delta_{\text{steer}}, \quad \alpha_r = \text{atan2}(v_y - L_r\omega, |v_x| + \epsilon), \quad \beta = \text{atan2}(v_y, |v_x| + \epsilon)$$
  - Pacejka-lite lateral tire saturation $F_{y,\{f,r\}} = -\mu F_z \tanh(C_\alpha \alpha_{\{f,r\}})$ integrated over 2 substeps per `1/60s` tick.
  - Persistent rear-axle drift skid marks render on the asphalt whenever $|\beta| > 0.12\text{ rad}$.

- **Non-Self-Intersecting Spline Track & Anti-Park Reward (`src/engine/track.ts`, `src/engine/simulation.ts`)**
  - Centripetal Catmull-Rom closed spline resampled to 180 uniform arc-length segments with parametric 2D ray-segment LiDAR (`[-75°, +75°]`, 9 beams).
  - **Track Pen** validates freehand closed loops with 2D segment-segment intersection checks (`hasSelfIntersection`) so custom ribbons never cross.
  - **Local-Window Monotonic Progress**: Evaluates $\Delta s_{\text{local}}$ strictly within `[trackIdx - 2, trackIdx + 4]` (preventing cross-lane teleportation), paired with an explicit anti-park penalty when $v_x < 0.15 v_{\max}$.

---

## Pit-Wall Telemetry Cockpit Features

- **Full-Bleed Obsidian Circuit Viewport**: Double-rail illuminated boundaries, sector gates (`S1`, `S2`, `S3`), start/finish gantry, 8 autonomous cars with glowing 9-beam LiDAR fans, heading vs velocity vectors, and real rear-axle drift skid marks.
- **Timing Tower (`AG-01` .. `AG-08`)**: Live sorted leaderboard showing status (`RUN` / `DRIFT` / `CRASH`), speed, slip angle $\beta$, lap progress, and episode return. Click any row or car to inspect.
- **Critic $Q(s,a)$ Steering-Curve Oscilloscope**: Evaluates $Q_1, Q_2, \min(Q_1, Q_2)$ live across `steer ∈ [-1, +1]`, marking the Actor's policy $\mu(s)$ and Manual Override cursor.
- **Actor Policy Synapse Panel**: Real-time visualization of all `12 → 24 → 16 → 2` activations and weighted synapses.
- **Time Dilation & Controls**: `0.25×` Slow-Mo (or hold `SPACE`), `1×`, `5×`, `10×` Turbo, **Track Pen**, **3 Preset Circuits**, **Manual Steering Override** (`A`/`D` or slider to prove live $Q$-value collapse toward walls), **Crash-Frame Scrubber**, and **Wipe Brain**.

---

## Quick Start & Verification

```bash
npm install
npm run selfcheck        # Runs physics, raycast, finite-diff MLP, and TD3 training checks
npm run typecheck        # tsc --noEmit
npm run build            # Builds relative-path production bundle to dist/ (base: './')
npm run dev              # Launches local Vite dev server
```

---

## Project Layout

```text
src/
├── engine/
│   ├── types.ts         # Shared simulation, telemetry, and snapshot interfaces
│   ├── track.ts         # Catmull-Rom spline builder, 3 presets, raycast, local window
│   ├── physics.ts       # 2D Dynamic Bicycle drift physics (alpha_f, alpha_r, beta, Pacejka)
│   ├── mlp.ts           # Zero-GC Float32Array MLP, analytical backprop, Adam, Polyak
│   ├── td3.ts           # ReplayBuffer & Twin-Critic TD3-Lite Actor-Critic
│   ├── simulation.ts    # 8-agent parallel loop, anti-park reward, crash-frame snapshots
│   └── selfCheck.ts     # Automated verification suite (tsx / node)
└── components/
    ├── CircuitCanvas.tsx        # High-DPI racing grid, LiDAR fans, drift marks, Track Pen
    ├── AgentLeaderboard.tsx     # Pit-Wall AG-01..08 timing tower
    ├── QCurveOscilloscope.tsx   # Live Critic Q(s,a) steering-curve oscilloscope
    ├── NeuralNetPanel.tsx       # Live 12->24->16->2 synapse activation visualizer
    ├── TelemetrySparklines.tsx  # Episode Return & TD-Error / Huber Loss sparklines
    ├── TopBar.tsx               # Presets, Track Pen, 0.25x-10x speed, Wipe Brain
    └── BottomDeck.tsx           # Sparklines, Manual Override, Crash-Frame Scrubber
```
