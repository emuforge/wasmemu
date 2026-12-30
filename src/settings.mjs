/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Categorizes flat emuforge core settings (`core.hello.settings`) into player-facing groups
 * matching `frontend/src/core_settings.rs` so cores stay pure and expose one flat list.
 */

export const SETTING_CATEGORIES = Object.freeze([
  "video",
  "audio",
  "enhancements",
  "input",
  "system",
]);

const EXACT_CATEGORY = new Map([
  // Video
  ["aspect", "video"],
  ["integer_scale", "video"],
  ["show_fps", "video"],
  ["vsync", "video"],
  ["fullscreen", "video"],
  ["render_scale", "video"],
  ["internal_resolution", "video"],
  ["resolution_scale", "video"],
  ["widescreen", "video"],
  ["widescreen_hack", "video"],
  ["crop_overscan", "video"],
  ["overscan", "video"],
  ["palette", "video"],
  ["color_correction", "video"],
  ["colour_correction", "video"],
  ["lcd_ghosting", "video"],
  ["phosphor", "video"],
  ["bloom", "video"],
  ["persistence", "video"],
  ["brightness", "video"],
  ["line_width", "video"],
  ["overlay_opacity", "video"],
  ["screen_layout", "video"],
  ["screen_gap", "video"],
  ["deinterlace", "video"],
  ["dither", "video"],
  ["dithering", "video"],
  ["texture_filter", "video"],
  ["texture_filtering", "video"],
  ["tex_filter", "video"],
  ["tex_filter_extra", "video"],
  ["pgxp", "video"],
  ["pgxp_perspective", "video"],
  ["pgxp_culling", "video"],
  ["pgxp_depth", "video"],
  ["wireframe", "video"],
  ["antialiasing", "video"],
  ["fxaa", "video"],
  ["downsample", "video"],
  ["true_color", "video"],
  ["msaa", "video"],
  ["anisotropic", "video"],
  ["anisotropy", "video"],
  ["texture_compression", "video"],
  // Audio
  ["volume", "audio"],
  ["mute", "audio"],
  ["sound", "audio"],
  ["audio_sync", "audio"],
  ["audio_filter", "audio"],
  ["low_pass_filter", "audio"],
  ["adpcm_volume", "audio"],
  ["hrtf", "audio"],
  ["md_plus", "audio"],
  ["msu1", "audio"],
  ["fm_sound", "audio"],
  ["stereo", "audio"],
  // Enhancements
  ["overclock", "enhancements"],
  ["cpu_overclock", "enhancements"],
  ["sprite_limit", "enhancements"],
  ["no_sprite_limit", "enhancements"],
  ["runahead", "enhancements"],
  ["fast_forward", "enhancements"],
  ["fps_limit", "enhancements"],
  ["async_shaders", "enhancements"],
  ["cd_speed", "enhancements"],
  ["fast_boot", "enhancements"],
  ["skip_bios", "enhancements"],
  // Input
  ["rumble", "input"],
  ["controller", "input"],
  ["controller_type", "input"],
  ["pad_type", "input"],
  ["pak", "input"],
  ["expansion_pak", "system"],
  ["lightgun", "input"],
  ["mouse", "input"],
  ["deadzone", "input"],
  ["analog_deadzone", "input"],
  ["turbo", "input"],
  ["port1", "input"],
  ["port2", "input"],
  // System
  ["region", "system"],
  ["model", "system"],
  ["hardware", "system"],
  ["console", "system"],
  ["rtc_mode", "system"],
  ["language", "system"],
  ["memory_use", "system"],
  ["bios", "system"],
]);

/**
 * Classifies one `CoreSetting` from `core.hello.settings` into a UI category.
 */
export function classifySetting(setting) {
  const id = String(setting?.id || "").toLowerCase();
  if (EXACT_CATEGORY.has(id)) return EXACT_CATEGORY.get(id);

  if (/(audio|sound|volume|music|pcm|ym|fm_|psg|adpcm|msu1|md_plus|mixer|reverb)/.test(id)) {
    return "audio";
  }
  if (/(video|screen|scale|res|aspect|palette|color|colour|crop|overscan|bloom|phosphor|lcd|filter|shader|dither|widescreen|pgxp|msaa|aniso|interlace|overlay|frame_blend|gamma|bright)/.test(id)) {
    return "video";
  }
  if (/(overclock|sprite|fast_|speed|turbo_cd|enhance|hack|runahead|async|fps_limit)/.test(id)) {
    return "enhancements";
  }
  if (/(input|pad|ctrl|controller|stick|deadzone|rumble|gun|mouse|touch|pak|port|zapper|multitap)/.test(id)) {
    return "input";
  }
  return "system";
}

/**
 * Groups `core.hello.settings` into non-empty ordered category buckets.
 */
export function groupSettings(settings) {
  const buckets = new Map(SETTING_CATEGORIES.map((cat) => [cat, []]));
  const list = Array.isArray(settings) ? settings : [];
  for (const s of list) {
    if (!s || !s.id || s.owner === "app") continue;
    const cat = classifySetting(s);
    buckets.get(cat).push(s);
  }
  const out = [];
  for (const cat of SETTING_CATEGORIES) {
    const items = buckets.get(cat);
    if (items.length > 0) out.push({ category: cat, items });
  }
  return out;
}
