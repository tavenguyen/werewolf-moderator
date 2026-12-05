#!/usr/bin/env python3
"""
Objective Web Audio OfflineAudioContext benchmark comparing OLD voice amplifier DSP
vs NEW 7-stage NELE/SSDRC voice DSP on real game MP3 assets.
"""

from __future__ import annotations

import argparse
import base64
import json
import sys
from pathlib import Path
from typing import Any

from playwright.sync_api import sync_playwright

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8")

LEVELS = [100, 125, 175, 250, 350]
DEFAULT_FILES = [
    "assets/audio-raw/day_prince_reveal_v2.mp3",
    "assets/audio-raw/night_start.mp3",
]


def launch_chromium_with_fallback(playwright_instance: Any) -> Any:
    last_error: Exception | None = None
    for kwargs in (
        {"headless": True},
        {"headless": True, "channel": "chrome"},
        {"headless": True, "channel": "msedge"},
    ):
        try:
            return playwright_instance.chromium.launch(**kwargs)
        except Exception as exc:
            last_error = exc
    assert last_error is not None
    raise last_error


BENCHMARK_JS = r"""
async ({ clips, levels }) => {
  const MAX_AMPLIFIER_PERCENT = 350;
  const DEFAULT_SOFT_CLIP_SAMPLES = 2049;
  const SOFT_CLIP_CEILING = 0.96;
  const DEFAULT_TARGET_RMS_DBFS = -16;
  const DEFAULT_GATE_DBFS = -45;
  const MIN_CLIP_NORMALIZATION_GAIN = 0.75;
  const MAX_CLIP_NORMALIZATION_GAIN = 2.0;
  const MAX_NORMALIZED_RAW_PEAK = 1.6;

  const round2 = (v) => Math.round(v * 100) / 100;
  const round3 = (v) => Math.round(v * 1000) / 1000;

  const computeOldDspParams = (levelPercent) => {
    const linearGain = levelPercent / 100;
    return {
      voiceGain: Math.min(1, linearGain),
      boostGain: linearGain > 1 ? linearGain : 1,
      presenceFrequencyHz: 2600,
      presenceQ: 1.0,
      presenceDb: levelPercent > 100 ? ((levelPercent - 100) / (MAX_AMPLIFIER_PERCENT - 100)) * 5 : 0,
      limiter: {
        threshold: -4,
        knee: 6,
        ratio: 12,
        attack: 0.003,
        release: 0.15,
      },
    };
  };

  const computeNewDspParams = (levelPercent) => {
    const t = levelPercent <= 100 ? 0 : (levelPercent - 100) / (MAX_AMPLIFIER_PERCENT - 100);
    return {
      voiceGain: Math.min(1, levelPercent / 100),
      highPass: {
        frequencyHz: t === 0 ? 60 : Math.round(60 + 130 * Math.pow(t, 0.65)),
        Q: 0.707,
      },
      presenceFrequencyHz: 2800,
      presenceQ: 0.9,
      presenceDb: t === 0 ? 0 : round2(5.5 * Math.pow(t, 0.8)),
      clarityShelf: {
        frequencyHz: 4800,
        gainDb: t === 0 ? 0 : round2(2.5 * Math.pow(t, 0.85)),
      },
      compressor: {
        threshold: t === 0 ? -8 : round2(-8 - 18 * Math.pow(t, 0.8)),
        knee: round2(12 - 4 * t),
        ratio: t === 0 ? 1.5 : round2(1.5 + 4.0 * Math.pow(t, 0.85)),
        attack: 0.005,
        release: 0.12,
      },
      makeupGain: t === 0 ? 1 : round3(1 + 1.85 * Math.pow(t, 0.78)),
      softClipDrive: t === 0 ? 0 : round2(2.4 * t),
      limiter: {
        threshold: -1.0,
        knee: 1.5,
        ratio: 20,
        attack: 0.001,
        release: 0.08,
      },
    };
  };

  const generateSoftClipCurve = (drive, samples = DEFAULT_SOFT_CLIP_SAMPLES) => {
    const safeSamples = samples % 2 === 0 ? samples + 1 : samples;
    const quantizedDrive = Math.round(Math.max(0, Math.min(5, drive)) * 10) / 10;
    const curve = new Float32Array(safeSamples);
    const mid = (safeSamples - 1) / 2;
    if (quantizedDrive === 0) {
      for (let i = 0; i < safeSamples; i += 1) {
        curve[i] = (2 * i) / (safeSamples - 1) - 1;
      }
    } else {
      const denom = Math.tanh(quantizedDrive);
      for (let i = 0; i < safeSamples; i += 1) {
        const x = (2 * i) / (safeSamples - 1) - 1;
        curve[i] = (SOFT_CLIP_CEILING * Math.tanh(quantizedDrive * x)) / denom;
      }
    }
    curve[mid] = 0;
    return curve;
  };

  const computeBufferLoudnessGain = (audioBuffer) => {
    const chCount = Math.min(2, audioBuffer.numberOfChannels);
    const channels = [];
    let totalSamples = 0;
    for (let ch = 0; ch < chCount; ch += 1) {
      const data = audioBuffer.getChannelData(ch);
      channels.push(data);
      totalSamples += data.length;
    }
    if (totalSamples === 0) return { normalizationGain: 1, activeRmsDbfs: -Infinity, peakLinear: 0 };

    const stride = Math.max(1, Math.floor(totalSamples / 16000));
    const gateLinear = Math.pow(10, DEFAULT_GATE_DBFS / 20);
    let sumSq = 0;
    let gatedCount = 0;
    let peakLinear = 0;

    for (const data of channels) {
      for (let i = 0; i < data.length; i += stride) {
        const abs = Math.abs(data[i]);
        if (abs > peakLinear) peakLinear = abs;
        if (abs >= gateLinear) {
          sumSq += abs * abs;
          gatedCount += 1;
        }
      }
    }
    if (gatedCount < 32 || sumSq <= 0) {
      return { normalizationGain: 1, activeRmsDbfs: -Infinity, peakLinear };
    }
    const activeRmsDbfs = 20 * Math.log10(Math.sqrt(sumSq / gatedCount));
    const rawGain = Math.pow(10, (DEFAULT_TARGET_RMS_DBFS - activeRmsDbfs) / 20);
    let gain = Math.min(MAX_CLIP_NORMALIZATION_GAIN, Math.max(MIN_CLIP_NORMALIZATION_GAIN, rawGain));
    if (peakLinear > 0) {
      const peakCap = Math.max(MIN_CLIP_NORMALIZATION_GAIN, MAX_NORMALIZED_RAW_PEAK / peakLinear);
      gain = Math.min(gain, peakCap);
    }
    return {
      normalizationGain: round3(gain),
      activeRmsDbfs: round2(activeRmsDbfs),
      peakLinear: round3(peakLinear),
    };
  };

  const b64ToArrayBuffer = (b64) => {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes.buffer;
  };

  const renderGraph = async (sourceBuffer, mode, levelPercent, clipAutoLevelGain) => {
    const offline = new OfflineAudioContext(
      sourceBuffer.numberOfChannels,
      sourceBuffer.length,
      sourceBuffer.sampleRate
    );
    const src = offline.createBufferSource();
    src.buffer = sourceBuffer;

    if (mode === 'old') {
      const dsp = computeOldDspParams(levelPercent);
      const voiceGain = offline.createGain();
      voiceGain.gain.value = dsp.voiceGain;
      const boostGain = offline.createGain();
      boostGain.gain.value = dsp.boostGain;
      const presence = offline.createBiquadFilter();
      presence.type = 'peaking';
      presence.frequency.value = dsp.presenceFrequencyHz;
      presence.Q.value = dsp.presenceQ;
      presence.gain.value = dsp.presenceDb;
      const limiter = offline.createDynamicsCompressor();
      limiter.threshold.value = dsp.limiter.threshold;
      limiter.knee.value = dsp.limiter.knee;
      limiter.ratio.value = dsp.limiter.ratio;
      limiter.attack.value = dsp.limiter.attack;
      limiter.release.value = dsp.limiter.release;

      src.connect(voiceGain);
      voiceGain.connect(boostGain);
      boostGain.connect(presence);
      presence.connect(limiter);
      limiter.connect(offline.destination);
    } else {
      const dsp = computeNewDspParams(levelPercent);
      let tail = src;

      if (clipAutoLevelGain !== 1) {
        const clipGain = offline.createGain();
        clipGain.gain.value = clipAutoLevelGain;
        tail.connect(clipGain);
        tail = clipGain;
      }

      const voiceGain = offline.createGain();
      voiceGain.gain.value = dsp.voiceGain;
      tail.connect(voiceGain);
      tail = voiceGain;

      const hp = offline.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = dsp.highPass.frequencyHz;
      hp.Q.value = dsp.highPass.Q;
      tail.connect(hp);
      tail = hp;

      const presence = offline.createBiquadFilter();
      presence.type = 'peaking';
      presence.frequency.value = dsp.presenceFrequencyHz;
      presence.Q.value = dsp.presenceQ;
      presence.gain.value = dsp.presenceDb;
      tail.connect(presence);
      tail = presence;

      const clarity = offline.createBiquadFilter();
      clarity.type = 'highshelf';
      clarity.frequency.value = dsp.clarityShelf.frequencyHz;
      clarity.gain.value = dsp.clarityShelf.gainDb;
      tail.connect(clarity);
      tail = clarity;

      const comp = offline.createDynamicsCompressor();
      comp.threshold.value = dsp.compressor.threshold;
      comp.knee.value = dsp.compressor.knee;
      comp.ratio.value = dsp.compressor.ratio;
      comp.attack.value = dsp.compressor.attack;
      comp.release.value = dsp.compressor.release;
      tail.connect(comp);
      tail = comp;

      const makeup = offline.createGain();
      makeup.gain.value = dsp.makeupGain;
      tail.connect(makeup);
      tail = makeup;

      const shaper = offline.createWaveShaper();
      shaper.oversample = '2x';
      shaper.curve = generateSoftClipCurve(dsp.softClipDrive);
      tail.connect(shaper);
      tail = shaper;

      const limiter = offline.createDynamicsCompressor();
      limiter.threshold.value = dsp.limiter.threshold;
      limiter.knee.value = dsp.limiter.knee;
      limiter.ratio.value = dsp.limiter.ratio;
      limiter.attack.value = dsp.limiter.attack;
      limiter.release.value = dsp.limiter.release;
      tail.connect(limiter);
      limiter.connect(offline.destination);
    }

    src.start(0);
    return offline.startRendering();
  };

  const filterAndRender = async (renderedBuffer, setupFilterChain) => {
    const offline = new OfflineAudioContext(
      1,
      renderedBuffer.length,
      renderedBuffer.sampleRate
    );
    const monoSrc = offline.createBufferSource();
    // Mixdown to mono safely via channel 0 (all voice assets are mono or symmetric stereo)
    const monoBuf = offline.createBuffer(1, renderedBuffer.length, renderedBuffer.sampleRate);
    const dst = monoBuf.getChannelData(0);
    const chCount = renderedBuffer.numberOfChannels;
    for (let ch = 0; ch < chCount; ch += 1) {
      const chData = renderedBuffer.getChannelData(ch);
      for (let i = 0; i < chData.length; i += 1) {
        dst[i] += chData[i] / chCount;
      }
    }
    monoSrc.buffer = monoBuf;
    const endNode = setupFilterChain(offline, monoSrc);
    endNode.connect(offline.destination);
    monoSrc.start(0);
    return offline.startRendering();
  };

  const analyzeRenderedBuffer = async (renderedBuffer) => {
    const gateLinear = Math.pow(10, DEFAULT_GATE_DBFS / 20);
    const data = renderedBuffer.getChannelData(0);
    const activeMask = new Uint8Array(data.length);

    let peakLinear = 0;
    let clippedSamples = 0;
    let activeSumSq = 0;
    let activeCount = 0;

    for (let i = 0; i < data.length; i += 1) {
      const abs = Math.abs(data[i]);
      if (abs > peakLinear) peakLinear = abs;
      if (abs > 0.999) clippedSamples += 1;
      if (abs >= gateLinear) {
        activeMask[i] = 1;
        activeSumSq += abs * abs;
        activeCount += 1;
      }
    }

    const activeRmsDbfs = activeCount > 0 ? 20 * Math.log10(Math.sqrt(activeSumSq / activeCount)) : -120;
    const peakDbfs = peakLinear > 0 ? 20 * Math.log10(peakLinear) : -120;
    const crestFactorDb = peakDbfs - activeRmsDbfs;

    // K-weighted LUFS (ITU-R BS.1770: highshelf 1681.97 Hz +4.0 dB Q=0.707 -> highpass 38.14 Hz Q=0.5)
    const kBuf = await filterAndRender(renderedBuffer, (ctx, src) => {
      const shelf = ctx.createBiquadFilter();
      shelf.type = 'highshelf';
      shelf.frequency.value = 1681.97;
      shelf.Q.value = 0.707;
      shelf.gain.value = 4.0;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 38.14;
      hp.Q.value = 0.5;
      src.connect(shelf);
      shelf.connect(hp);
      return hp;
    });
    const kData = kBuf.getChannelData(0);
    let kSumSq = 0;
    let kCount = 0;
    for (let i = 0; i < kData.length; i += 1) {
      const abs = Math.abs(kData[i]);
      if (abs >= gateLinear) {
        kSumSq += abs * abs;
        kCount += 1;
      }
    }
    const kWeightedLufs = kCount > 0 ? -0.691 + 10 * Math.log10(kSumSq / kCount) : -120;

    // SII 2-4 kHz speech intelligibility band (bandpass 2800 Hz Q=1.4)
    const siiBuf = await filterAndRender(renderedBuffer, (ctx, src) => {
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 2800;
      bp.Q.value = 1.4;
      src.connect(bp);
      return bp;
    });
    const siiData = siiBuf.getChannelData(0);
    let siiSumSq = 0;
    let siiCount = 0;
    for (let i = 0; i < siiData.length; i += 1) {
      if (activeMask[i]) {
        const s = siiData[i];
        siiSumSq += s * s;
        siiCount += 1;
      }
    }
    const siiBandDbfs = siiCount > 0 && siiSumSq > 0 ? 10 * Math.log10(siiSumSq / siiCount) : -120;

    // <180 Hz excursion rumble band (lowpass 180 Hz Q=0.707)
    const subBuf = await filterAndRender(renderedBuffer, (ctx, src) => {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 180;
      lp.Q.value = 0.707;
      src.connect(lp);
      return lp;
    });
    const subData = subBuf.getChannelData(0);
    let subSumSq = 0;
    let subCount = 0;
    for (let i = 0; i < subData.length; i += 1) {
      if (activeMask[i]) {
        const s = subData[i];
        subSumSq += s * s;
        subCount += 1;
      }
    }
    const subBassDbfs = subCount > 0 && subSumSq > 0 ? 10 * Math.log10(subSumSq / subCount) : -120;

    return {
      activeRmsDbfs: round2(activeRmsDbfs),
      kWeightedLufs: round2(kWeightedLufs),
      siiBandDbfs: round2(siiBandDbfs),
      subBassDbfs: round2(subBassDbfs),
      crestFactorDb: round2(crestFactorDb),
      peakLinear: round3(peakLinear),
      peakDbfs: round2(peakDbfs),
      clippedSamples,
    };
  };

  const decodeCtx = new OfflineAudioContext(1, 1, 48000);
  const results = [];

  for (const clip of clips) {
    const ab = b64ToArrayBuffer(clip.base64);
    const sourceBuffer = await decodeCtx.decodeAudioData(ab);
    const rawStats = computeBufferLoudnessGain(sourceBuffer);
    const rows = [];

    for (const level of levels) {
      const oldBuf = await renderGraph(sourceBuffer, 'old', level, 1);
      const newBuf = await renderGraph(sourceBuffer, 'new', level, rawStats.normalizationGain);
      const oldMetrics = await analyzeRenderedBuffer(oldBuf);
      const newMetrics = await analyzeRenderedBuffer(newBuf);
      rows.push({
        level,
        old: oldMetrics,
        new: newMetrics,
      });
    }

    results.push({
      name: clip.name,
      durationSec: round2(sourceBuffer.duration),
      sampleRate: sourceBuffer.sampleRate,
      rawActiveRmsDbfs: rawStats.activeRmsDbfs,
      rawPeakLinear: rawStats.peakLinear,
      clipAutoLevelGain: rawStats.normalizationGain,
      rows,
    });
  }

  return results;
}
"""


def evaluate_acceptance(results: list[dict[str, Any]]) -> tuple[bool, list[str]]:
    failures: list[str] = []
    for clip in results:
        rows = clip["rows"]
        lufs_seq = [r["new"]["kWeightedLufs"] for r in rows]
        for i in range(1, len(lufs_seq)):
            if lufs_seq[i] <= lufs_seq[i - 1]:
                failures.append(
                    f"{clip['name']}: NEW LUFS not strictly increasing at {rows[i]['level']}% "
                    f"({lufs_seq[i]} <= {lufs_seq[i - 1]})"
                )

        row_350 = rows[-1]
        delta_350 = row_350["new"]["kWeightedLufs"] - row_350["old"]["kWeightedLufs"]
        if delta_350 < 1.5:
            failures.append(
                f"{clip['name']}: NEW 350% LUFS ({row_350['new']['kWeightedLufs']}) exceeds OLD 350% "
                f"({row_350['old']['kWeightedLufs']}) by {delta_350:.2f} dB (< 1.50 dB)"
            )

        for r in rows:
            if r["new"]["clippedSamples"] != 0:
                failures.append(
                    f"{clip['name']} @ {r['level']}%: NEW clippedSamples={r['new']['clippedSamples']} (!= 0)"
                )
    return len(failures) == 0, failures


def print_results_table(results: list[dict[str, Any]]) -> None:
    print("\n=== NELE/SSDRC Voice DSP Acoustic Benchmark ===")
    for clip in results:
        print(
            f"\nFile: {clip['name']} | dur={clip['durationSec']}s | sr={clip['sampleRate']}Hz | "
            f"rawRMS={clip['rawActiveRmsDbfs']} dBFS | clipNormGain={clip['clipAutoLevelGain']}x"
        )
        print(
            f"{'Level':>5} | {'OLD LUFS':>8} | {'NEW LUFS':>8} | {'ΔLUFS':>6} | "
            f"{'OLD SII':>7} | {'NEW SII':>7} | {'ΔSII':>6} | {'Sub180Δ':>7} | "
            f"{'Crest':>6} | {'Peak dB':>7} | {'Clip':>4}"
        )
        print("-" * 98)
        for r in clip["rows"]:
            o = r["old"]
            n = r["new"]
            d_lufs = n["kWeightedLufs"] - o["kWeightedLufs"]
            d_sii = n["siiBandDbfs"] - o["siiBandDbfs"]
            d_sub = n["subBassDbfs"] - o["subBassDbfs"]
            print(
                f"{r['level']:>4}% | {o['kWeightedLufs']:>8.2f} | {n['kWeightedLufs']:>8.2f} | "
                f"{d_lufs:>+6.2f} | {o['siiBandDbfs']:>7.2f} | {n['siiBandDbfs']:>7.2f} | "
                f"{d_sii:>+6.2f} | {d_sub:>+7.2f} | {n['crestFactorDb']:>6.2f} | "
                f"{n['peakDbfs']:>7.2f} | {n['clippedSamples']:>4}"
            )


def main() -> int:
    parser = argparse.ArgumentParser(description="Acoustic benchmark for OLD vs NELE/SSDRC voice DSP.")
    parser.add_argument(
        "--files",
        default=",".join(DEFAULT_FILES),
        help="Comma-separated MP3 paths relative to repo root.",
    )
    parser.add_argument(
        "--out-json",
        default="",
        help="Optional path to save full JSON benchmark output.",
    )
    args = parser.parse_args()

    repo_root = Path(__file__).resolve().parent.parent
    clips_payload: list[dict[str, str]] = []
    for rel in [p.strip() for p in args.files.split(",") if p.strip()]:
        mp3_path = (repo_root / rel).resolve()
        if not mp3_path.is_file():
            print(f"[FAIL] Missing MP3 file: {mp3_path}", file=sys.stderr)
            return 1
        clips_payload.append(
            {
                "name": rel,
                "base64": base64.b64encode(mp3_path.read_bytes()).decode("ascii"),
            }
        )

    with sync_playwright() as p:
        browser = launch_chromium_with_fallback(p)
        try:
            page = browser.new_page()
            page.set_content("<!doctype html><html><body></body></html>")
            results = page.evaluate(BENCHMARK_JS, {"clips": clips_payload, "levels": LEVELS})
        finally:
            browser.close()

    print_results_table(results)

    if args.out_json.strip():
        out_path = Path(args.out_json.strip())
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(results, indent=2), encoding="utf-8")
        print(f"\nSaved JSON report to: {out_path}")

    passed, failures = evaluate_acceptance(results)
    if passed:
        print("\n[PASS] All NELE/SSDRC acoustic criteria met (monotonic LUFS, >= +1.5 dB @ 350%, 0 clipped samples).")
        return 0

    print("\n[FAIL] Acoustic criteria failed:", file=sys.stderr)
    for item in failures:
        print(f"  - {item}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
