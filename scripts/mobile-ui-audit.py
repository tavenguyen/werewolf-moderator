#!/usr/bin/env python3
"""
Reusable Playwright mobile UI/UX & speaker-test audit script for Ma Soi Host.
Runs against an existing --url or spawns `bun src/server/index.ts` on a free localhost port.
"""

from __future__ import annotations

import argparse
import json
import os
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

from playwright.sync_api import Page, Route, sync_playwright

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8")


IOS_USER_AGENT = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) "
    "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1"
)
ANDROID_USER_AGENT = (
    "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36"
)

LONG_VIETNAMESE_PLAYERS = [
    "Nguyễn Hoàng Minh Khôi",
    "Trần Thị Phương Thảo",
    "Phạm Ngọc Bảo Trâm",
    "Lê Quốc Khánh Duy",
    "Vũ Minh Nhật Anh",
    "Đặng Thị Thuỳ Linh",
]


AUDIT_JS = r"""
() => {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const horizontalOverflowPx = Math.max(
    0,
    Math.round(document.documentElement.scrollWidth - vw)
  );

  const isVisible = (el) => {
    if (!el || !(el instanceof Element)) return false;
    const style = getComputedStyle(el);
    if (
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      parseFloat(style.opacity || '1') === 0
    ) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0.5 && rect.height > 0.5;
  };

  const describeEl = (el) => {
    const cls =
      typeof el.className === 'string'
        ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 3).join('.')
        : '';
    const idPart = el.id ? `#${el.id}` : '';
    const tag = el.tagName.toLowerCase();
    const text = (el.textContent || el.getAttribute('aria-label') || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 40);
    return {
      selector: `${tag}${idPart}${cls ? '.' + cls : ''}`,
      text,
    };
  };

  const hasScrollableAncestor = (el) => {
    let cur = el.parentElement;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      const st = getComputedStyle(cur);
      if (
        (st.overflowY === 'auto' || st.overflowY === 'scroll') &&
        cur.scrollHeight > cur.clientHeight + 2
      ) {
        return true;
      }
      cur = cur.parentElement;
    }
    return document.documentElement.scrollHeight > vh + 2;
  };

  const clippedControls = [];
  const clipTargets = document.querySelectorAll(
    'button, a, input, textarea, select, [role="dialog"], .speaker-amp-popover'
  );
  for (const el of clipTargets) {
    if (!isVisible(el)) continue;
    const rect = el.getBoundingClientRect();
    const reasons = [];
    if (rect.left < -1 || rect.right > vw + 1) {
      reasons.push('offscreen-horizontal');
    }
    if (rect.bottom > vh + 1 && !hasScrollableAncestor(el)) {
      reasons.push('offscreen-bottom-unscrollable');
    }

    const checkOverflowClip =
      el.matches('[role="dialog"], .speaker-amp-popover, button') &&
      !el.closest('.feedback-honeypot-field');
    if (checkOverflowClip) {
      let ancestor = el.parentElement;
      while (ancestor && ancestor !== document.body) {
        const st = getComputedStyle(ancestor);
        if (st.overflowX === 'hidden' || st.overflowX === 'clip') {
          const aRect = ancestor.getBoundingClientRect();
          if (rect.left < aRect.left - 2 || rect.right > aRect.right + 2) {
            reasons.push('ancestor-overflow-x-clip');
            break;
          }
        }
        ancestor = ancestor.parentElement;
      }
    }

    if (reasons.length > 0) {
      const info = describeEl(el);
      clippedControls.push({
        ...info,
        reasons,
        rect: {
          left: Math.round(rect.left),
          right: Math.round(rect.right),
          top: Math.round(rect.top),
          bottom: Math.round(rect.bottom),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        },
      });
      if (clippedControls.length >= 20) break;
    }
  }

  const smallTouchTargets = [];
  const touchCandidates = document.querySelectorAll(
    'button, input[type="range"], input[type="checkbox"], a'
  );
  for (const el of touchCandidates) {
    if (!isVisible(el)) continue;
    if (el.hasAttribute('disabled') || el.getAttribute('aria-hidden') === 'true') continue;
    if (el.classList.contains('release-modal-backdrop-btn') || el.classList.contains('feedback-modal-backdrop-btn')) {
      continue;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    if (rect.width < 44 || rect.height < 44) {
      const minDim = Math.min(rect.width, rect.height);
      const info = describeEl(el);
      smallTouchTargets.push({
        tag: el.tagName.toLowerCase(),
        className: typeof el.className === 'string' ? el.className.trim() : '',
        text: info.text,
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        severity: minDim < 36 ? 'high' : 'medium',
      });
    }
  }

  const iosZoomInputs = [];
  const zoomCandidates = document.querySelectorAll(
    'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="file"]), textarea, select'
  );
  for (const el of zoomCandidates) {
    if (!isVisible(el)) continue;
    if (el.getAttribute('aria-hidden') === 'true' || el.tabIndex === -1) continue;
    const fontSize = parseFloat(getComputedStyle(el).fontSize || '16');
    if (fontSize < 16) {
      iosZoomInputs.push({
        fontSize: Math.round(fontSize * 10) / 10,
        id: el.id || '',
        placeholder: el.getAttribute('placeholder') || '',
        className: typeof el.className === 'string' ? el.className.trim() : '',
      });
    }
  }

  const isClippedOutOfScrollBox = (el) => {
    const r = el.getBoundingClientRect();
    let cur = el.parentElement;
    while (cur && cur !== document.body) {
      const st = getComputedStyle(cur);
      if (st.overflowY === 'auto' || st.overflowY === 'scroll' || st.overflowY === 'hidden') {
        const cr = cur.getBoundingClientRect();
        if (r.bottom <= cr.top + 1 || r.top >= cr.bottom - 1) {
          return true;
        }
      }
      cur = cur.parentElement;
    }
    return false;
  };

  const overlappingControls = [];
  const openDialogs = [...document.querySelectorAll('[role="dialog"]')].filter(isVisible);
  const topDialog = openDialogs.length > 0 ? openDialogs[openDialogs.length - 1] : null;
  const interactiveList = [...document.querySelectorAll('button, input, textarea, select, a')].filter(
    (el) => {
      if (!isVisible(el)) return false;
      if (el.getAttribute('aria-hidden') === 'true' || el.tabIndex === -1) return false;
      if (topDialog && !topDialog.contains(el)) return false;
      if (isClippedOutOfScrollBox(el)) return false;
      return true;
    }
  );

  for (let i = 0; i < interactiveList.length; i += 1) {
    const a = interactiveList[i];
    const ra = a.getBoundingClientRect();
    for (let j = i + 1; j < interactiveList.length; j += 1) {
      const b = interactiveList[j];
      if (a.contains(b) || b.contains(a)) continue;
      const rb = b.getBoundingClientRect();
      const overlapW = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
      const overlapH = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
      if (overlapW >= 8 && overlapH >= 8) {
        overlappingControls.push({
          a: describeEl(a),
          b: describeEl(b),
          overlapW: Math.round(overlapW),
          overlapH: Math.round(overlapH),
        });
        if (overlappingControls.length >= 15) break;
      }
    }
    if (overlappingControls.length >= 15) break;
  }

  const textOverflowIssues = [];
  const textCandidates = document.querySelectorAll(
    'button, h1, h2, h3, h4, label, [class*="badge"], [class*="pill"]'
  );
  for (const el of textCandidates) {
    if (!isVisible(el)) continue;
    const st = getComputedStyle(el);
    if (
      el.scrollWidth > el.clientWidth + 3 &&
      st.textOverflow !== 'ellipsis' &&
      st.overflowX !== 'auto' &&
      st.overflowX !== 'scroll'
    ) {
      const info = describeEl(el);
      textOverflowIssues.push({
        ...info,
        scrollWidth: Math.round(el.scrollWidth),
        clientWidth: Math.round(el.clientWidth),
      });
      if (textOverflowIssues.length >= 20) break;
    }
  }

  const brokenImages = [];
  for (const img of document.querySelectorAll('img')) {
    if (!isVisible(img)) continue;
    if (img.complete && img.naturalWidth === 0) {
      brokenImages.push({
        src: img.getAttribute('src') || '',
        alt: img.getAttribute('alt') || '',
      });
    }
  }

  return {
    horizontalOverflowPx,
    viewport: { width: vw, height: vh },
    clippedControls,
    smallTouchTargets,
    iosZoomInputs,
    overlappingControls,
    textOverflowIssues,
    brokenImages,
  };
}
"""


def find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def wait_for_server_health(base_url: str, timeout_sec: float = 15.0) -> None:
    deadline = time.monotonic() + timeout_sec
    health_url = f"{base_url.rstrip('/')}/health"
    last_error = "unknown"
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(health_url, timeout=1.5) as resp:
                if resp.status == 200:
                    return
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            last_error = str(exc)
        time.sleep(0.25)
    raise RuntimeError(f"Server did not become healthy at {health_url} within {timeout_sec}s: {last_error}")


def parse_viewports(raw: str) -> list[tuple[int, int]]:
    viewports: list[tuple[int, int]] = []
    for part in raw.split(","):
        token = part.strip().lower()
        if not token:
            continue
        if "x" not in token:
            raise ValueError(f"Invalid viewport '{token}'. Expected WIDTHxHEIGHT.")
        w_str, h_str = token.split("x", 1)
        viewports.append((int(w_str), int(h_str)))
    if not viewports:
        raise ValueError("No valid viewports provided.")
    return viewports


def audit_and_capture(
    page: Page,
    scene_dir: Path,
    scene_name: str,
    extra: dict[str, Any] | None = None,
) -> dict[str, Any]:
    audit_data = page.evaluate(AUDIT_JS)
    screenshot_path = scene_dir / f"{scene_name}.png"
    page.screenshot(path=str(screenshot_path), full_page=False)
    record: dict[str, Any] = {
        "scene": scene_name,
        "status": "ok",
        "screenshot": str(screenshot_path),
        "audit": audit_data,
    }
    if extra:
        record.update(extra)
    return record


def hide_dev_hud(page: Page) -> None:
    page.evaluate(
        """() => {
          const el = document.querySelector('.demo-nav-wrapper');
          if (el) el.setAttribute('data-audit-hidden', '1');
          let styleEl = document.getElementById('audit-hide-dev-hud');
          if (!styleEl) {
            styleEl = document.createElement('style');
            styleEl.id = 'audit-hide-dev-hud';
            styleEl.textContent = '.demo-nav-wrapper { display: none !important; }';
            document.head.appendChild(styleEl);
          }
        }"""
    )


def show_dev_hud(page: Page) -> None:
    page.evaluate(
        """() => {
          const styleEl = document.getElementById('audit-hide-dev-hud');
          if (styleEl) styleEl.remove();
        }"""
    )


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


def run_viewport_audit(
    playwright_instance: Any,
    base_url: str,
    out_dir: Path,
    width: int,
    height: int,
) -> dict[str, Any]:
    vp_label = f"{width}x{height}"
    vp_dir = out_dir / vp_label
    vp_dir.mkdir(parents=True, exist_ok=True)

    user_agent = IOS_USER_AGENT if width >= 375 else ANDROID_USER_AGENT
    browser = launch_chromium_with_fallback(playwright_instance)
    context = browser.new_context(
        viewport={"width": width, "height": height},
        is_mobile=True,
        has_touch=True,
        device_scale_factor=2 if width <= 375 else 3,
        user_agent=user_agent,
    )
    page = context.new_page()
    page.set_default_timeout(5000)

    console_errors: list[str] = []
    page_errors: list[str] = []
    http_errors: list[dict[str, Any]] = []
    ignore_aborted_media = False

    def on_console(msg: Any) -> None:
        if msg.type == "error":
            if ignore_aborted_media and ("Failed to fetch" in msg.text or "net::ERR_FAILED" in msg.text):
                return
            console_errors.append(msg.text)

    def on_pageerror(err: Any) -> None:
        page_errors.append(str(err))

    def on_response(resp: Any) -> None:
        if resp.status >= 400:
            http_errors.append({"url": resp.url, "status": resp.status})

    page.on("console", on_console)
    page.on("pageerror", on_pageerror)
    page.on("response", on_response)

    scenes: list[dict[str, Any]] = []

    def run_scene(scene_name: str, fn: Any) -> None:
        try:
            extra = fn()
            result = audit_and_capture(page, vp_dir, scene_name, extra)
            scenes.append(result)
            a = result["audit"]
            print(
                f"  [{vp_label}] OK  {scene_name} (ov={a['horizontalOverflowPx']}px clip={len(a['clippedControls'])} small={len(a['smallTouchTargets'])} zoom={len(a['iosZoomInputs'])} ovlp={len(a['overlappingControls'])} txt={len(a['textOverflowIssues'])})",
                flush=True,
            )
        except Exception as exc:
            err_shot = vp_dir / f"{scene_name}_error.png"
            try:
                page.screenshot(path=str(err_shot), full_page=False)
            except Exception:
                pass
            print(f"  [{vp_label}] ERR {scene_name}: {str(exc).splitlines()[0]}", flush=True)
            scenes.append(
                {
                    "scene": scene_name,
                    "status": "error",
                    "error": str(exc),
                }
            )

    try:
        page.goto(base_url, wait_until="networkidle", timeout=15000)
        page.wait_for_timeout(500)

        # 01_home_night
        run_scene("01_home_night", lambda: None)

        # 02_home_day
        def scene_home_day() -> None:
            page.locator(".home-ambient-pill").tap()
            page.wait_for_timeout(300)

        run_scene("02_home_day", scene_home_day)
        try:
            page.locator(".home-ambient-pill").tap()
            page.wait_for_timeout(200)
        except Exception:
            pass

        # 03_home_join_modal
        def scene_join_modal() -> None:
            page.locator(".btn-join-hero").tap()
            page.locator(".home-modal-card").wait_for(state="visible", timeout=3000)
            page.wait_for_timeout(250)

        run_scene("03_home_join_modal", scene_join_modal)
        try:
            page.locator(".modal-close-btn").first.tap()
            page.wait_for_timeout(200)
        except Exception:
            page.keyboard.press("Escape")

        # 04_home_create_modal
        def scene_create_modal() -> None:
            page.locator(".btn-create-hero").tap()
            page.locator(".home-modal-card").wait_for(state="visible", timeout=3000)
            page.wait_for_timeout(250)

        run_scene("04_home_create_modal", scene_create_modal)

        # 05_home_create_amp_popover
        def scene_create_amp_popover() -> None:
            page.locator(".home-modal-card .speaker-amp-trigger").tap()
            page.locator(".speaker-amp-popover").wait_for(state="visible", timeout=3000)
            page.wait_for_timeout(250)

        run_scene("05_home_create_amp_popover", scene_create_amp_popover)
        try:
            page.keyboard.press("Escape")
            page.wait_for_timeout(150)
        except Exception:
            pass

        # 06_home_create_speaker_test
        def scene_speaker_test() -> dict[str, Any]:
            btn = page.locator(".create-speaker-outline-btn")
            btn.tap()
            page.wait_for_timeout(700)
            fb_el = page.locator(".create-speaker-feedback")
            fb_text = fb_el.inner_text() if fb_el.count() > 0 else ""
            return {"speakerTestText": fb_text}

        run_scene("06_home_create_speaker_test", scene_speaker_test)
        try:
            if page.locator(".create-speaker-outline-btn.is-testing").count() > 0:
                page.locator(".create-speaker-outline-btn").tap()
                page.wait_for_timeout(150)
        except Exception:
            pass

        # 07_home_create_speaker_offline
        def scene_speaker_offline() -> dict[str, Any]:
            nonlocal ignore_aborted_media
            ignore_aborted_media = True

            def abort_media(route: Route) -> None:
                route.abort()

            page.route("**/media/**", abort_media)
            try:
                page.locator(".create-speaker-outline-btn").tap()
                page.wait_for_timeout(800)
                fb_el = page.locator(".create-speaker-feedback")
                fb_text = fb_el.inner_text() if fb_el.count() > 0 else ""
                return {"offlineSpeakerFeedbackText": fb_text}
            finally:
                page.unroute("**/media/**", abort_media)
                ignore_aborted_media = False

        run_scene("07_home_create_speaker_offline", scene_speaker_offline)
        try:
            page.locator(".modal-close-btn").first.tap()
            page.wait_for_timeout(200)
        except Exception:
            page.keyboard.press("Escape")

        # 08_home_release_modal
        def scene_release_modal() -> None:
            page.locator(".hero-updates-btn").tap()
            page.locator('[role="dialog"]').first.wait_for(state="visible", timeout=3000)
            page.wait_for_timeout(250)

        run_scene("08_home_release_modal", scene_release_modal)
        page.keyboard.press("Escape")
        page.wait_for_timeout(200)

        # 09_home_feedback_modal
        def scene_feedback_modal() -> None:
            page.locator(".hero-feedback-btn").tap()
            page.locator('[role="dialog"]').first.wait_for(state="visible", timeout=3000)
            page.wait_for_timeout(250)

        run_scene("09_home_feedback_modal", scene_feedback_modal)
        page.keyboard.press("Escape")
        page.wait_for_timeout(200)

        # 10_home_rules_drawer
        def scene_rules_drawer() -> None:
            page.get_by_role("button", name="Luật và vai trò").tap()
            page.wait_for_timeout(300)

        run_scene("10_home_rules_drawer", scene_rules_drawer)
        page.keyboard.press("Escape")
        page.wait_for_timeout(200)

        # 11_lobby_single_device
        lobby_entered = False

        def scene_lobby_single_device() -> None:
            nonlocal lobby_entered
            page.locator(".btn-create-hero").tap()
            page.locator(".home-modal-card").wait_for(state="visible", timeout=3000)
            page.wait_for_timeout(200)
            page.locator("button", has_text="1 máy dùng chung").tap()
            page.wait_for_timeout(150)
            page.locator(".create-submit-btn").tap()
            page.locator(".lobby-page-compact").wait_for(state="visible", timeout=5000)
            lobby_entered = True
            page.wait_for_timeout(300)

            name_input = page.locator('input[placeholder*="Tên mới"]').first
            if name_input.count() > 0:
                for pname in LONG_VIETNAMESE_PLAYERS:
                    name_input.fill(pname)
                    name_input.press("Enter")
                    page.wait_for_timeout(80)
            page.wait_for_timeout(250)

        run_scene("11_lobby_single_device", scene_lobby_single_device)

        if lobby_entered:
            # Switch to deck tab on mobile if visible before opening preset/settings modals
            def ensure_deck_tab() -> None:
                deck_tab = page.locator("button", has_text="Bộ bài").first
                if deck_tab.count() > 0 and deck_tab.is_visible():
                    deck_tab.tap()
                    page.wait_for_timeout(200)

            # 12_lobby_preset_modal
            def scene_lobby_preset() -> None:
                ensure_deck_tab()
                preset_btn = page.locator("button", has_text="Gợi ý bài").first
                preset_btn.tap()
                page.wait_for_timeout(250)

            run_scene("12_lobby_preset_modal", scene_lobby_preset)
            page.keyboard.press("Escape")
            page.wait_for_timeout(200)

            # 13_lobby_settings_modal
            def scene_lobby_settings() -> None:
                ensure_deck_tab()
                settings_btn = page.locator("button", has_text="Luật phòng").first
                settings_btn.tap()
                page.wait_for_timeout(250)

            run_scene("13_lobby_settings_modal", scene_lobby_settings)
            page.keyboard.press("Escape")
            page.wait_for_timeout(200)

            # 14b_live_reveal: try starting real single-device game
            def scene_live_reveal() -> None:
                start_btn = page.locator("button", has_text="Bắt đầu ván").first
                if start_btn.count() > 0 and start_btn.is_enabled():
                    start_btn.tap()
                    page.wait_for_timeout(600)
                else:
                    raise RuntimeError("Start game button is not enabled in single-device lobby.")

            run_scene("14b_live_reveal", scene_live_reveal)

        # ?dev=1 screens (14..18) via keyboard shortcuts [3..7] with HUD hidden
        dev_url = f"{base_url.rstrip('/')}/?dev=1"
        page.goto(dev_url, wait_until="networkidle", timeout=15000)
        page.wait_for_timeout(400)
        hide_dev_hud(page)

        dev_scenes = [
            ("14_dev_reveal", "3"),
            ("15_dev_night", "4"),
            ("16_dev_day", "5"),
            ("17_dev_host", "6"),
            ("18_dev_summary", "7"),
        ]
        for scene_name, shortcut_key in dev_scenes:
            def make_dev_fn(key_char: str):
                def _run() -> None:
                    page.keyboard.press(key_char)
                    page.wait_for_timeout(350)
                return _run

            run_scene(scene_name, make_dev_fn(shortcut_key))

    finally:
        context.close()
        browser.close()

    return {
        "viewport": vp_label,
        "consoleErrors": console_errors,
        "pageErrors": page_errors,
        "httpErrors": http_errors,
        "scenes": scenes,
    }


def summarize_report(report: dict[str, Any]) -> None:
    print("\n=== Mobile UI/UX & Speaker Audit Summary ===")
    for vp_entry in report["viewports"]:
        vp = vp_entry["viewport"]
        print(
            f"\n[{vp}] consoleErrors={len(vp_entry['consoleErrors'])}, "
            f"pageErrors={len(vp_entry['pageErrors'])}, "
            f"httpErrors={len(vp_entry['httpErrors'])}"
        )
        print(
            f"{'Scene':<32} {'Status':<7} {'Overflow':>8} {'Clip':>5} {'Touch<44':>8} "
            f"{'Zoom<16':>7} {'Overlap':>7} {'TextClip':>8} {'ImgErr':>6}"
        )
        print("-" * 96)
        for sc in vp_entry["scenes"]:
            if sc["status"] != "ok":
                print(f"{sc['scene']:<32} ERROR   ({sc.get('error', '')[:50]})")
                continue
            a = sc["audit"]
            print(
                f"{sc['scene']:<32} ok      "
                f"{a['horizontalOverflowPx']:>8} "
                f"{len(a['clippedControls']):>5} "
                f"{len(a['smallTouchTargets']):>8} "
                f"{len(a['iosZoomInputs']):>7} "
                f"{len(a['overlappingControls']):>7} "
                f"{len(a['textOverflowIssues']):>8} "
                f"{len(a['brokenImages']):>6}"
            )
            if "speakerTestText" in sc:
                print(f"   -> speakerTestText: {sc['speakerTestText']!r}")
            if "offlineSpeakerFeedbackText" in sc:
                print(f"   -> offlineSpeakerFeedbackText: {sc['offlineSpeakerFeedbackText']!r}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Playwright mobile UI/UX & speaker-test audit.")
    parser.add_argument("--url", default="", help="Existing server URL; spawns local server if omitted.")
    parser.add_argument("--out-dir", default="tmp-mobile-audit", help="Output folder for PNGs and report.json.")
    parser.add_argument(
        "--viewports",
        default="360x800,375x667,390x844",
        help="Comma-separated WIDTHxHEIGHT viewports.",
    )
    args = parser.parse_args()

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    viewports = parse_viewports(args.viewports)

    server_proc: subprocess.Popen[str] | None = None
    base_url = args.url.strip()

    try:
        if not base_url:
            port = find_free_port()
            base_url = f"http://127.0.0.1:{port}"
            env = os.environ.copy()
            env["HOST"] = "127.0.0.1"
            env["PORT"] = str(port)
            repo_root = Path(__file__).resolve().parent.parent
            server_proc = subprocess.Popen(
                ["bun", "src/server/index.ts"],
                cwd=str(repo_root),
                env=env,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.PIPE,
                text=True,
            )
            wait_for_server_health(base_url, timeout_sec=15.0)

        viewport_reports: list[dict[str, Any]] = []
        with sync_playwright() as p:
            for width, height in viewports:
                vp_report = run_viewport_audit(p, base_url, out_dir, width, height)
                viewport_reports.append(vp_report)

        full_report = {
            "baseUrl": base_url,
            "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "viewports": viewport_reports,
        }
        report_path = out_dir / "report.json"
        report_path.write_text(json.dumps(full_report, ensure_ascii=False, indent=2), encoding="utf-8")

        summarize_report(full_report)
        print(f"\nReport written to: {report_path}")
        return 0
    finally:
        if server_proc is not None:
            server_proc.terminate()
            try:
                server_proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                server_proc.kill()


if __name__ == "__main__":
    raise SystemExit(main())
