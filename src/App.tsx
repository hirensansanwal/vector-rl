import { useCallback, useEffect, useRef, useState } from 'react';
import { AgentLeaderboard } from './components/AgentLeaderboard.tsx';
import { CircuitCanvas } from './components/CircuitCanvas.tsx';
import { NeuralNetPanel } from './components/NeuralNetPanel.tsx';
import { QCurveOscilloscope } from './components/QCurveOscilloscope.tsx';
import { TelemetrySparklines } from './components/TelemetrySparklines.tsx';
import { TopBar } from './components/TopBar.tsx';
import { ManualOverrideState, VectorRLSimulation } from './engine/simulation.ts';
import { createPresetTrack } from './engine/track.ts';
import { TrackData } from './engine/types.ts';

type InspectorTab = 'brain' | 'learning';

export function App() {
  const simRef = useRef<VectorRLSimulation | null>(null);
  if (!simRef.current) {
    simRef.current = new VectorRLSimulation(0, 2025);
  }
  const sim = simRef.current;

  const [timeScale, setTimeScale] = useState<number>(1);
  const [spaceSlowMo, setSpaceSlowMo] = useState<boolean>(false);
  const [trackPenActive, setTrackPenActive] = useState<boolean>(false);
  const [inspectedAgentId, setInspectedAgentId] = useState<number>(0);
  const [scrubIndex, setScrubIndex] = useState<number | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('brain');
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

  useEffect(() => {
    sim.inspectedAgentId = inspectedAgentId;
  }, [sim, inspectedAgentId]);

  useEffect(() => {
    sim.manualOverride = manualOverride;
  }, [sim, manualOverride]);

  useEffect(() => {
    let rafId = 0;
    let stepAccum = 0;
    let lastUiSync = 0;

    const loop = (now: number) => {
      const { effectiveTimeScale: scale, scrubIndex: scrub, trackPenActive: drawing } =
        controlsRef.current;

      if (scrub === null && !drawing) {
        stepAccum += scale;
        const stepsToRun = Math.floor(stepAccum);
        stepAccum -= stepsToRun;

        const budgetStart = performance.now();
        for (let i = 0; i < stepsToRun; i++) {
          sim.step(3);
          if (i >= 2 && performance.now() - budgetStart > 11.5) {
            stepAccum = 0;
            break;
          }
        }
      }

      if (now - lastUiSync >= 40) {
        lastUiSync = now;
        setUiPulse((v) => (v + 1) % 1_000_000);
      }

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [sim]);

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
    <div className="w-screen h-screen bg-[#0B101B] text-[#E2E8F0] flex flex-col overflow-hidden">
      <TopBar
        activeTrackId={sim.track.id}
        trackPenActive={trackPenActive}
        timeScale={effectiveTimeScale}
        metrics={metrics}
        onSelectPreset={handleSelectPreset}
        onToggleTrackPen={() => setTrackPenActive((p) => !p)}
        onSetTimeScale={(s) => setTimeScale(s)}
        onWipeBrain={handleWipeBrain}
      />

      {/* Track-First Layout: ~76% Proving Ground Hero + 340px Right Telemetry Rail */}
      <main className="flex-1 min-h-0 grid grid-cols-[1fr_340px] bg-[#0B101B]">
        <section className="relative min-w-0 min-h-0 overflow-hidden">
          <CircuitCanvas
            track={sim.track}
            cars={sim.cars}
            skidMarks={sim.skidMarks}
            ghostTrails={sim.ghostTrails}
            inspectedAgentId={inspectedAgentId}
            scrubSnapshot={scrubSnapshot}
            snapshots={sim.snapshots}
            scrubIndex={scrubIndex}
            trackPenActive={trackPenActive}
            showAllLidar={true}
            timeScale={effectiveTimeScale}
            manualOverride={manualOverride}
            qCurveInfo={qCurveInfo}
            onSelectAgent={(id) => {
              setScrubIndex(null);
              setInspectedAgentId(id);
            }}
            onCommitCustomTrack={handleCommitCustomTrack}
            onCancelTrackPen={() => setTrackPenActive(false)}
            onChangeManualOverride={setManualOverride}
            onScrubChange={setScrubIndex}
          />
        </section>

        {/* Right Telemetry Rail */}
        <aside className="bg-[#0F1623] border-l border-slate-800/90 flex flex-col min-h-0">
          <AgentLeaderboard
            cars={displayCars}
            inspectedAgentId={displayAgentId}
            onSelectAgent={(id) => {
              setScrubIndex(null);
              setInspectedAgentId(id);
            }}
          />

          {/* 2-Tab Inspector */}
          <div className="px-3.5 pt-2.5 pb-2 border-b border-slate-800/80 flex items-center gap-1.5">
            <button
              onClick={() => setInspectorTab('brain')}
              className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
                inspectorTab === 'brain'
                  ? 'bg-[#10B981]/15 text-[#34D399] border border-[#10B981]/40'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              Brain &amp; Q-Curve
            </button>
            <button
              onClick={() => setInspectorTab('learning')}
              className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
                inspectorTab === 'learning'
                  ? 'bg-[#10B981]/15 text-[#34D399] border border-[#10B981]/40'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              Learning Curves
            </button>
          </div>

          <div className="flex-1 min-h-0 p-3.5 flex flex-col gap-3.5 overflow-hidden">
            {inspectorTab === 'brain' ? (
              <>
                <QCurveOscilloscope
                  curve={qCurveInfo.curve}
                  actorSteer={qCurveInfo.actorSteer}
                  activeSteer={qCurveInfo.activeSteer}
                  manualOverrideEnabled={manualOverride.enabled && !scrubSnapshot}
                />
                <NeuralNetPanel snapshot={neuralSnapshot} />
              </>
            ) : (
              <TelemetrySparklines sparklines={sim.sparklines} metrics={metrics} />
            )}
          </div>
        </aside>
      </main>
    </div>
  );
}

export default App;
