import { describe, expect, it } from "vitest";
import { SpikeLog, loafEvidence, overlaps, type Evidence, type Spike } from "../src/core/spikes";

function spike(start: number, end: number): Spike {
  return {
    run: 1,
    ms: end - start,
    start,
    end,
    at: 0,
    mode: "run",
    phase: "stage 1",
    sinceRunMs: 0,
    prevWorkMs: 0,
    workMs: null,
    heapBeforeMB: null,
    heapAfterMB: null,
    programsBefore: 11,
    programsAfter: 11,
    evidence: [],
  };
}
const ev = (start: number, ms: number, kind: Evidence["kind"] = "longtask"): Evidence => ({ kind, start, ms });

describe("spike log", () => {
  it("overlap is strict at the edges", () => {
    expect(overlaps({ start: 100, end: 250 }, { start: 90, ms: 20 })).toBe(true);
    expect(overlaps({ start: 100, end: 250 }, { start: 240, ms: 100 })).toBe(true);
    expect(overlaps({ start: 100, end: 250 }, { start: 50, ms: 50 })).toBe(false);
    expect(overlaps({ start: 100, end: 250 }, { start: 250, ms: 10 })).toBe(false);
  });

  it("matches evidence that arrives after the spike, as observers deliver it", () => {
    const log = new SpikeLog();
    log.addSpike(spike(1000, 1150));
    log.addSpike(spike(5000, 5060));
    log.addEvidence(ev(1010, 140, "loaf"));
    log.addEvidence(ev(3000, 60));
    log.addEvidence(ev(5005, 40, "timer"));
    expect(log.spikes[0].evidence.map((e) => e.kind)).toEqual(["loaf"]);
    expect(log.spikes[1].evidence.map((e) => e.kind)).toEqual(["timer"]);
  });

  it("matches evidence that arrived before the spike was seen, once", () => {
    const log = new SpikeLog();
    const e = ev(1010, 140);
    log.addEvidence(e);
    log.addSpike(spike(1000, 1150));
    log.addEvidence(ev(9000, 60));
    expect(log.spikes[0].evidence).toEqual([e]);
  });

  it("stays bounded", () => {
    const log = new SpikeLog(3);
    for (let i = 0; i < 5; i++) log.addSpike(spike(i * 1000, i * 1000 + 100));
    expect(log.spikes).toHaveLength(3);
    for (let i = 0; i < 20; i++) log.addEvidence(ev(2010 + i, 50));
    expect(log.spikes[2].evidence).toHaveLength(8);
  });
});

describe("long animation frame summary", () => {
  it("keeps the longest scripts with file and position, and splits script and render time", () => {
    const e = loafEvidence({
      startTime: 1000,
      duration: 152.34,
      blockingDuration: 102.3,
      renderStart: 1140,
      scripts: [
        { duration: 4, invokerType: "event-listener", invoker: "BroadcastChannel.onmessage", sourceURL: "http://x/assets/main-abc.js", sourceCharPosition: 10 },
        { duration: 120, invokerType: "user-callback", invoker: "FrameRequestCallback", sourceURL: "http://x/assets/main-abc.js", sourceCharPosition: 4242, sourceFunctionName: "frame" },
      ],
    });
    expect(e.kind).toBe("loaf");
    expect(e.ms).toBe(152.3);
    expect(e.scriptMs).toBe(124);
    expect(e.renderMs).toBe(12.3);
    expect(e.scripts?.[0]).toBe("120 ms user-callback FrameRequestCallback main-abc.js:4242 frame");
    expect(e.scripts).toHaveLength(2);
  });

  it("copes with an entry that has no scripts (time spent outside any script)", () => {
    const e = loafEvidence({ startTime: 0, duration: 80 });
    expect(e.scriptMs).toBe(0);
    expect(e.renderMs).toBe(0);
    expect(e.scripts).toEqual([]);
  });
});
