# VECTOR // RL — Plain-English Study Guide

Welcome to your own complete guide to owning **`VECTOR // RL`**. Nothing here uses TensorFlow, PyTorch, or ONNX—every raycast, tire slip force, neural network multiply, and Bellman gradient runs in pure TypeScript inside the browser.

---

## 1. The Plain-English Mental Model

Imagine teaching **8 identical race drivers** at the exact same time using one shared notebook:

1. **The Eyes (9-Beam LiDAR + Speedometer):** Every 1/60th of a second, each car fires 9 virtual laser beams in a fan from `-75°` left to `+75°` right and checks how far away the walls are, plus its own forward speed ($v_x$), sideways slide speed ($v_y$), and spin rate ($\omega$). Those 12 numbers are the **State $s_t$**.
2. **The Driver (Actor Network $\mu_\phi$):** A tiny 3-layer neural network (`12 → 24 → 16 → 2`) reads those 12 numbers and outputs two continuous controls: **steering** (`-1` full left to `+1` full right) and **throttle** (`0` to `1`).
3. **The Coach (Twin Critic Networks $Q_{\theta_1}, Q_{\theta_2}$):** Two separate neural networks (`14 → 32 → 24 → 1`) look at **both** the 12 car sensors *and* the driver's chosen steering/throttle, and predict: *"If you make that move right now, how many total points will you earn before crashing?"*
4. **Learning From Mistakes (TD3-Lite):**
   - Every car writes every frame `(state, action, reward, next_state, crashed)` into a shared **Replay Buffer** (`16,384` slots). With 8 cars at `10×` Turbo, they fill it at ~4,800 transitions per second.
   - Each training step grabs 64 random memories from the notebook.
   - It computes what *actually* happened one step later (`TD Target = reward + 0.965 * min(Q1', Q2')`). The difference between the Coach's prediction and reality is the **TD Error ($\delta$)**—that's why TD Error spikes red when a car slams into a newly drawn corner!
   - The Coach updates its weights to predict more accurately, and the Driver nudges its weights in whichever direction makes the Coach's `Q1` score go UP.

---

## 2. How Each Engine File Works

### `src/engine/track.ts` — Circuits, Raycasting & Track Pen
- **Closed Spline Ribbon:** Takes your control points (or a preset circuit), fits a smooth **Centripetal Catmull-Rom** curve, and resamples it into 180 evenly spaced centerline segments. Inner and outer walls sit `±48` units perpendicular to each point.
- **Why Centripetal Catmull-Rom?** Standard splines can overshoot and create tiny loops on tight corners; centripetal (`alpha = 0.5`) stays smooth and predictable.
- **2D Ray-Segment Intersection:** To find where each laser beam hits a wall, we solve two linear equations in 2D (`t` along the ray, `u` along the wall segment). If `t >= 0` and `0 <= u <= 1`, the ray hit that wall at distance `t`.
- **Anti-Cross Track Pen:** While you draw with your mouse, `hasSelfIntersection` checks every pair of non-adjacent line segments using 2D cross-product orientation (`ccw`). If your line crosses itself, the UI blocks it immediately so the track never creates an impossible pretzel.
- **Local-Window Tracking:** To measure how far around the track a car drove (`deltaS`), we ONLY search segments `[trackIdx - 2, trackIdx + 4]` around its last known position. That stops a car from "teleporting" its progress count across a parallel lane or driving in tiny donuts to farm points.

### `src/engine/physics.ts` — 2D Dynamic Bicycle Drift Model
Most browser car demos just move a dot along `x += cos(theta) * speed`, which feels like a train on rails—zero drift! Instead, we separate **where the nose points ($\theta$)** from **which way the car is actually moving ($(v_x, v_y)$)**:
- **Slip Angles ($\alpha_f, \alpha_r, \beta$):**
  - $\beta = \text{atan2}(v_y, |v_x| + \epsilon)$ is the **body slip angle**—how sideways the car is sliding relative to its nose. When $|\beta| > 0.12\text{ rad}$ (~7°), the rear tires leave glowing skid marks on the asphalt.
  - Front tire slip $\alpha_f$ and rear tire slip $\alpha_r$ measure the angle between where each tire points and where that axle is actually traveling.
- **Pacejka-Lite Tire Curve:** Real rubber builds cornering force smoothly at small slip angles, then **saturates** (`-mu * Fz * tanh(C_alpha * alpha)`) when pushed too hard—causing smooth, controllable oversteer drifts!

### `src/engine/mlp.ts` & `src/engine/td3.ts` — Zero-GC Neural Nets & TD3-Lite
- **Flat `Float32Array` Memory:** Every weight, bias, gradient, and Adam momentum buffer lives in pre-allocated typed arrays—meaning zero garbage-collection hitches during 60fps training.
- **Why Twin Critics ($\min(Q_1, Q_2)$)?** A single Critic tends to overestimate noisy high values, and the Actor eagerly exploits those hallucinations. Taking the minimum of two independent Critics keeps Q-values honest.
- **Why Target Networks + Polyak Averaging ($\tau = 0.005$)?** Because the Bellman target $y = r + \gamma Q'(s', \mu'(s'))$ depends on the network's own outputs. Slow-moving target copies stop the Critic from chasing a violently moving target.
- **Why Delayed Actor Updates (`policyDelay = 2`)?** Gives the Critics two gradient steps to settle before the Actor shifts the policy.

### `src/engine/simulation.ts` — Anti-Park Reward & Crash Scrubber
- **Anti-Park Reward:**
  $$r_t = 0.16\,\Delta s_{\text{local}} + 0.22\,\frac{v_x}{v_{\max}} - 0.20\,\frac{|d_{\text{center}}|}{W} - 0.45\,\mathbb{I}[v_x < 0.15 v_{\max}] - 8.0\,\mathbb{I}_{\text{crash}}$$
  If a car tries to "play it safe" by parking on the start line ($v_x \approx 0$), it loses `-0.45` every frame! Driving fast near the centerline earns positive return, while crashing costs `-8.0`.
- **Crash-Frame Scrubber:** Automatically snapshots all 8 cars, the Q-curve, and neural activations whenever any car hits a barrier so you can rewind directly to the crash frame and see the TD-error spike.

---

## 3. 60-Second Live Demo Script

1. **0:00 – 0:15 (Launch & Wipe Brain):** Click **`WIPE BRAIN`** in the top bar. Watch all 8 cars crash almost immediately into Turn 1 from random weights. *"This is a Twin-Critic TD3 Actor-Critic running completely in pure TypeScript `Float32Array` kernels—zero ML libraries."*
2. **0:15 – 0:30 (Turbo Learning):** Click **`10× TURBO`** for ~4 seconds, then switch back to **`1× LIVE`**. Point at the **Episode Return** sparkline climbing past `+50` to `+150+` as cars begin drifting smoothly through the chicanes.
3. **0:30 – 0:45 (Track Pen Re-Adaptation):** Click **`TRACK PEN`**, sketch a tight brand-new hairpin loop on the canvas, and release. Watch the cars slam into your new corner, watch **TD-Error $|\delta|$** spike in Signal Vermilion, and watch them adapt within seconds.
4. **0:45 – 1:00 (0.25× Slow-Mo + Manual Q-Collapse Proof):** Hold **`SPACE`** (or click `0.25× SLOW`) as a car approaches a turn. Point at the **Critic $Q(s,a)$ Steering Curve** peaking for the safe apex angle, then drag the **Manual Steer Override** slider (or tap `A`/`D`) toward the outside wall to prove the live $Q$-value collapses on demand!

---

## 4. Tough Interview Questions & Crisp Answers

1. **Q: Why use Twin-Critic Actor-Critic (TD3-style) instead of REINFORCE or a genetic algorithm?**
   *A:* REINFORCE is on-policy and throws away every transition after one update with high gradient variance, and neuroevolution doesn't learn an explicit value function. TD3-Lite reuses thousands of crash/apex transitions off-policy via a shared Replay Buffer, and Clipped Double-Q ($\min Q_1, Q_2$) eliminates single-critic Q-overestimation bias.

2. **Q: How did you prevent cars from gaming the reward by parking or spinning in circles?**
   *A:* Progress $\Delta s_{\text{local}}$ is computed strictly within a local sliding window `[idx - 2, idx + 4]` along the spline (preventing circle-farming and cross-lane jumps), combined with an explicit `-0.45/step` idle penalty whenever $v_x < 0.15 v_{\max}$.

3. **Q: How do you know your custom backpropagation in `mlp.ts` has no silent sign or chain-rule bugs?**
   *A:* `src/engine/selfCheck.ts` runs a centered finite-difference gradient check ($\frac{f(x+\epsilon) - f(x-\epsilon)}{2\epsilon}$) verifying both parameter gradients ($\nabla_W$) and input-action gradients ($\nabla_a Q_1$) match analytical backprop within `< 1e-2`.
