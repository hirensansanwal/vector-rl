import { useCallback, useEffect, useRef, useState } from 'react';
import { AgentLeaderboard } from './components/AgentLeaderboard.tsx';
import { BottomDeck } from './components/BottomDeck.tsx';
import { CircuitCanvas } from './components/CircuitCanvas.tsx';
import { NeuralNetPanel } from './components/NeuralNetPanel.tsx';
import { QCurveOscilloscope } from './components/QCurveOscilloscope.tsx';
import { TopBar } from './components/TopBar.tsx';
import { ManualOverrideState, VectorRLSimulation } from './engine/simulation.ts';
import { createPresetTrack } from './engine/track.ts';
import { TrackData } from './engine/types.ts';

export function App() {
  const simRef = useRef<VectorRLSimulation | null>(null);
  if (!simRef.current) {
    simRef.current = new VectorRLSimulation(0, 2025);
  }
  const sim = simRef.current;

  const [timeScale, setTimeScale] = useState<number>(1);
  const [spaceSlowMo, setSpaceSlowMo] = useState<boolean>(false);
  const [trackPenActive, setTrackPenActive] = useState<boolean>(false);
  const [showAllLidar, setShowAllLidar] = useState<boolean>(true);
  const [inspectedAgentId, setInspectedAgentId] = useState<number>(0);
  const [scrubIndex, setScrubIndex] = useState<number | null>(null);
  const [manualOverride, setManualOverride] = useState<ManualOverrideState>({
    enabled: false,
    steer: 0,
    throttle: 0.85,
  });
  const [, setUiPulse] = useState<number>(0);

  const effectiveTimeScale = spaceSlowMo ? 0.25 : timeScale;

  const controlsRef = useRef({
    effectiveTimeScale,
    scrubIndex,
    trackPenActive,
  });
  controlsRef.current = {
    effectiveTimeScale,
    scrubIndex,
    trackPenActive,
  };

  // Sync inspectedAgentId & manualOverride into simulation engine
  useEffect(() => {
    sim.inspectedAgentId = inspectedAgentId;
  }, [sim, inspectedAgentId]);

  useEffect(() => {
    sim.manualOverride = manualOverride;
  }, [sim, manualOverride]);

  // Main 60Hz simulation & telemetry loop
  useEffect(() => {
    let rafId = 0;
    let stepAccum = 0;
    let lastUiSync = 0;

    const loop = (now: number) => {
      const { effectiveTimeScale: scale, scrubIndex: scrub, trackPenActive: drawing } =
        controlsRef.current;

      // Freeze physics while inspecting a scrubbed Replay Buffer frame or drawing track
      if (scrub === null && !drawing) {
        stepAccum += scale;
        const stepsToRun = Math.floor(stepAccum);
        stepAccum -= stepsToRun;

        const updatesPerStep = scale >= 5 ? 3 : 3;
        const budgetStart = performance.now();

        for (let i = 0; i < stepsToRun; i++) {
          sim.step(updatesPerStep);
          // Guard frame budget at 10x turbo so 60fps UI stays silky
          if (i >= 2 && performance.now() - budgetStart > 11.5) {
            stepAccum = 0;
            break;
          }
        }
      }

      // Sync React HUD telemetry at ~24Hz
      if (now - lastUiSync >= 40) {
        lastUiSync = now;
        setUiPulse((v) => (v + 1) % 1_000_000);
      }

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [sim]);

  // Keyboard shortcuts: Space (0.25x hold), 1-8 (select agent), A/D (manual steer), Esc (cancel)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        setSpaceSlowMo(true);
      } else if (e.key === 'Escape') {
        setTrackPenActive(false);
        setScrubIndex(null);
      } else if (e.key >= '1' && e.key <= '8') {
        setInspectedAgentId(parseInt(e.key, 10) - 1);
      } else if (e.key === 'a' || e.key === 'A' || e.key === 'ArrowLeft') {
        setManualOverride((prev) => ({ ...prev, enabled: true, steer: -0.85 }));
      } else if (e.key === 'd' || e.key === 'D' || e.key === 'ArrowRight') {
        setManualOverride((prev) => ({ ...prev, enabled: true, steer: 0.85 }));
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setSpaceSlowMo(false);
      } else if (
        e.key === 'a' ||
        e.key === 'A' ||
        e.key === 'ArrowLeft' ||
        e.key === 'd' ||
        e.key === 'D' ||
        e.key === 'ArrowRight'
      ) {
        setManualOverride((prev) => (prev.enabled ? { ...prev, steer: 0 } : prev));
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  const handleSelectPreset = useCallback(
    (idx: number) => {
      setTrackPenActive(false);
      setScrubIndex(null);
      sim.setTrack(createPresetTrack(idx), true);
      setUiPulse((v) => v + 1);
    },
    [sim]
  );

  const handleCommitCustomTrack = useCallback(
    (newTrack: TrackData) => {
      setTrackPenActive(false);
      setScrubIndex(null);
      sim.setTrack(newTrack, true);
      setUiPulse((v) => v + 1);
    },
    [sim]
  );

  const handleWipeBrain = useCallback(() => {
    setScrubIndex(null);
    sim.wipeBrain();
    setUiPulse((v) => v + 1);
  }, [sim]);

  const scrubSnapshot =
    scrubIndex !== null && sim.snapshots[scrubIndex] ? sim.snapshots[scrubIndex] : null;

  const metrics = sim.getMetrics();
  const displayCars = scrubSnapshot ? scrubSnapshot.cars : sim.cars;
  const displayAgentId = scrubSnapshot ? scrubSnapshot.inspectedAgentId : inspectedAgentId;

  const qCurveInfo = scrubSnapshot
    ? {
        curve: scrubSnapshot.qCurve,
        actorSteer: scrubSnapshot.actorSteer,
        activeSteer:
          scrubSnapshot.cars[scrubSnapshot.inspectedAgentId]?.steer ?? scrubSnapshot.actorSteer,
      }
    : sim.getInspectedQCurve();

  const baseNeural = sim.getInspectedNeuralSnapshot();
  const neuralSnapshot = scrubSnapshot
    ? {
        ...baseNeural,
        inputs: scrubSnapshot.actorInputs,
        h1: scrubSnapshot.actorH1,
        h2: scrubSnapshot.actorH2,
        outputs: scrubSnapshot.actorOutputs,
      }
    : baseNeural;

  return (
    <div className="w-screen h-screen bg-[#08080A] text-[#F1EFEA] flex flex-col overflow-hidden">
      <TopBar
        activeTrackId={sim.track.id}
        trackPenActive={trackPenActive}
        timeScale={effectiveTimeScale}
        showAllLidar={showAllLidar}
        metrics={metrics}
        onSelectPreset={handleSelectPreset}
        onToggleTrackPen={() => setTrackPenActive((p) => !p)}
        onSetTimeScale={(s) => setTimeScale(s)}
        onToggleAllLidar={() => setShowAllLidar((v) => !v)}
        onWipeBrain={handleWipeBrain}
      />

      {/* Main Pit-Wall Cockpit Workspace */}
      <main className="flex-1 min-h-0 grid grid-cols-[1fr_396px] gap-2.5 p-2.5 bg-[#08080A]">
        {/* Left/Center: Full-Bleed Obsidian Racing Grid & Circuit Viewport */}
        <section className="pitwall-panel rounded-sm overflow-hidden relative min-w-0 min-h-0">
          <CircuitCanvas
            track={sim.track}
            cars={sim.cars}
            skidMarks={sim.skidMarks}
            ghostTrails={sim.ghostTrails}
            inspectedAgentId={inspectedAgentId}
            scrubSnapshot={scrubSnapshot}
            trackPenActive={trackPenActive}
            showAllLidar={showAllLidar}
            timeScale={effectiveTimeScale}
            manualOverrideActive={manualOverride.enabled}
            onSelectAgent={(id) => {
              setScrubIndex(null);
              setInspectedAgentId(id);
            }}
            onCommitCustomTrack={handleCommitCustomTrack}
            onCancelTrackPen={() => setTrackPenActive(false)}
          />
        </section>

        {/* Right: Data-Rich Pit-Wall Telemetry Tower */}
        <aside className="flex flex-col gap-2.5 min-h-0">
          <AgentLeaderboard
            cars={displayCars}
            inspectedAgentId={displayAgentId}
            onSelectAgent={(id) => {
              setScrubIndex(null);
              setInspectedAgentId(id);
            }}
          />

          <QCurveOscilloscope
            curve={qCurveInfo.curve}
            actorSteer={qCurveInfo.actorSteer}
            activeSteer={qCurveInfo.activeSteer}
            manualOverrideEnabled={manualOverride.enabled && !scrubSnapshot}
          />

          <NeuralNetPanel snapshot={neuralSnapshot} />
        </aside>
      </main>

      <BottomDeck
        sparklines={sim.sparklines}
        metrics={metrics}
        manualOverride={manualOverride}
        qCurveInfo={qCurveInfo}
        snapshots={sim.snapshots}
        scrubIndex={scrubIndex}
        onChangeManualOverride={setManualOverride}
        onScrubChange={setScrubIndex}
      />
    </div>
  );
}

export default App;
