# VECTOR // RL

**Multi-Agent Twin-Critic (TD3-Lite) Continuous Actor-Critic & 2D Dynamic Bicycle Drift Telemetry Lab**

`VECTOR // RL` is a zero-dependency, 100% browser-native Reinforcement Learning simulation and Autonomous Proving Ground visualizer. Eight autonomous vehicles share a flat `Float32Array` Replay Buffer and train a continuous Actor-Critic policy from random initialization in real time—complete with 9-beam parametric LiDAR raycasting, 2D Dynamic Bicycle slip-angle drift physics, a freehand non-self-intersecting Track Pen, projected Waymo-style trajectory arcs, and live Critic $Q(s,a)$ & neural synapse inspection.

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

## Autonomous Proving Ground Interface

- **Track-First Proving Ground (75%+ Viewport)**: Matte tarmac `#121A2B` over midnight slate `#0B101B`, crisp `#CBD5E1` curbs, glowing Waymo Emerald projected steering trajectory arc ahead of the inspected car, floating spatial telemetry tag (`AG-0X · speed · slip`), soft Periwinkle 9-beam LiDAR fans, and subtle slate-gray rear-axle drift skid marks.
- **Fleet Leaderboard (`AG-01` .. `AG-08`)**: Live sorted leaderboard showing status (`TRACK` / `DRIFT` / `CRASH`), speed, slip angle $\beta$, and episode return. Click any row or car to inspect.
- **2-Tab Inspector (`Brain & Q-Curve` | `Learning Curves`)**: Live Critic $Q(s,a)$ steering-curve oscilloscope (`Q1`, `Q2`, `min(Q1, Q2)`), Actor `12 → 24 → 16 → 2` synapse activation graph, and Episode Return + TD-Error / Huber Loss sparklines.
- **Controls & Floating Overlays**: `Monza` / `Hairpin` / `Figure-8` presets + **Draw Track** pen, `0.25x` / `1x` / `5x` / `10x` speed selector (`Space` hold for slow-mo), `Reset Brain`, plus expandable **Manual Override** (`A`/`D` or slider proving live $Q$-value collapse) and **Crash Replay** scrubber pills.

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
    ├── CircuitCanvas.tsx        # High-DPI proving ground, LiDAR, trajectory arc, Track Pen & pills
    ├── AgentLeaderboard.tsx     # Fleet AG-01..08 telemetry leaderboard
    ├── QCurveOscilloscope.tsx   # Live Critic Q(s,a) steering-curve oscilloscope
    ├── NeuralNetPanel.tsx       # Live 12->24->16->2 synapse activation visualizer
    ├── TelemetrySparklines.tsx  # Episode Return & TD-Error / Huber Loss sparklines
    └── TopBar.tsx               # Presets, Draw Track, 0.25x-10x speed, Reset Brain & KPIs
```
