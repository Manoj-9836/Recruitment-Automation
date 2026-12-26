// Run with Node 24+ using node --test app/tests/mediaChecks.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkDevice, monitorVideo, microphoneLevel, openTestDevices,
} from "../src/components/proctoring/mediaChecks.ts";

test("a live camera needs a decoded frame and fresh frames after interruption", t => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const track = { readyState: "live", enabled: true, muted: false };
  const stream = { getVideoTracks: () => [track] };
  let frame;
  const video = {
    readyState: 4, videoWidth: 640, videoHeight: 480,
    play: async () => {},
    requestVideoFrameCallback(callback) { frame = callback; return 1; },
    cancelVideoFrameCallback() { frame = null; },
  };
  const stop = new AbortController();
  const hasFrame = monitorVideo(video, stream, stop.signal);
  assert.equal(hasFrame(), false);
  frame();
  assert.equal(hasFrame(), true);
  now = 2500;
  assert.equal(hasFrame(), false);
  frame();
  track.muted = true;
  assert.equal(hasFrame(), false);
  track.muted = false;
  assert.equal(hasFrame(), false);
  frame();
  assert.equal(hasFrame(), true);
  stop.abort();
  assert.equal(video.srcObject, null);
  assert.equal(frame, null);
  assert.equal(hasFrame(), false);
});

test("fallback camera monitoring detects a stalled playback clock", t => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const video = { currentTime: 1, readyState: 3, videoWidth: 320, videoHeight: 240, play: async () => {} };
  const stream = { getVideoTracks: () => [{ readyState: "live", enabled: true }] };
  const stop = new AbortController();
  const hasFrame = monitorVideo(video, stream, stop.signal);
  assert.equal(hasFrame(), true);
  now = 3000;
  assert.equal(hasFrame(), false);
  video.currentTime = 4;
  assert.equal(hasFrame(), true);
  stop.abort();
});

test("audio level measures signal strength without playing or recording audio", () => {
  let sound = 0;
  let disconnected = 0;
  const disconnect = () => { disconnected++; };
  const context = {
    createMediaStreamSource: () => ({ connect() {}, disconnect }),
    createAnalyser: () => ({ getFloatTimeDomainData(data) { data.fill(sound); }, disconnect }),
  };
  const stop = new AbortController();
  const read = microphoneLevel(context, {}, stop.signal);
  assert.equal(read(), 0);
  sound = -0.125;
  assert.equal(read(), 0.125);
  stop.abort();
  assert.equal(disconnected, 2);
});

test("cancelling readiness releases tracks even when permission resolves late", async t => {
  const stop = new AbortController();
  let stopped = false;
  t.after(() => { delete navigator.mediaDevices; });
  navigator.mediaDevices = {
    getUserMedia: async () => ({ getTracks: () => [{ stop() { stopped = true; } }] }),
  };
  const pending = checkDevice("camera", stop.signal);
  stop.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(stopped, true);
});

test("blocked access closes fullscreen and audio after unlocking audio first", async t => {
  const actions = [];
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.AudioContext;
    delete navigator.mediaDevices;
  });
  globalThis.window = globalThis;
  globalThis.AudioContext = class {
    async resume() { actions.push("resume"); }
    async close() { actions.push("close"); }
  };
  globalThis.document = {
    documentElement: {
      async requestFullscreen() {
        actions.push("fullscreen");
        document.fullscreenElement = this;
      },
    },
    async exitFullscreen() { actions.push("exit"); },
  };
  navigator.mediaDevices = {
    async getUserMedia() { throw new DOMException("Blocked", "NotAllowedError"); },
  };
  await assert.rejects(openTestDevices(), /Allow camera and microphone/);
  assert.deepEqual(actions, ["resume", "fullscreen", "close", "exit"]);
});
