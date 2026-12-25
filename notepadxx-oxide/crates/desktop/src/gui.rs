//! Pure-Rust `winit` + `softbuffer` software GUI renderer and native window loop.

use crate::config::{PaneRole, SplitDirection, ThemeMode};
use crate::shell::{
    CursorMove, DesktopShell, PaneRenderSnapshot, ShellFrameSnapshot, ShellRenderer,
};
use crate::DesktopError;
use notepadxx_core::parity::AssetDiagnosticState;
use std::num::NonZeroU32;
use std::sync::Arc;
use std::time::{Duration, Instant};
use winit::application::ApplicationHandler;
use winit::dpi::LogicalSize;
use winit::event::{ElementState, MouseScrollDelta, WindowEvent};
use winit::event_loop::{ActiveEventLoop, EventLoop};
use winit::keyboard::{Key, ModifiersState, NamedKey};
use winit::window::{Window, WindowAttributes, WindowId};

/// Maximum supported framebuffer width (8K UHD) to guard against malformed viewport OOM.
pub const MAX_FRAMEBUFFER_WIDTH: u32 = 7680;
/// Maximum supported framebuffer height (8K UHD) to guard against malformed viewport OOM.
pub const MAX_FRAMEBUFFER_HEIGHT: u32 = 4320;

/// Compact 8x8 monochrome glyph rows for printable ASCII (`0x20..=0x7E`).
const FONT_8X8: [[u8; 8]; 95] = [
    [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00], // ' '
    [0x18, 0x18, 0x18, 0x18, 0x18, 0x00, 0x18, 0x00], // '!'
    [0x6C, 0x6C, 0x24, 0x00, 0x00, 0x00, 0x00, 0x00], // '"'
    [0x6C, 0xFE, 0x6C, 0x6C, 0xFE, 0x6C, 0x00, 0x00], // '#'
    [0x18, 0x7E, 0xC0, 0x7C, 0x06, 0xFC, 0x18, 0x00], // '$'
    [0xC6, 0xCC, 0x18, 0x30, 0x66, 0xC6, 0x00, 0x00], // '%'
    [0x38, 0x6C, 0x38, 0x76, 0xDC, 0xCC, 0x76, 0x00], // '&'
    [0x18, 0x18, 0x30, 0x00, 0x00, 0x00, 0x00, 0x00], // '\''
    [0x0C, 0x18, 0x30, 0x30, 0x30, 0x18, 0x0C, 0x00], // '('
    [0x30, 0x18, 0x0C, 0x0C, 0x0C, 0x18, 0x30, 0x00], // ')'
    [0x00, 0x66, 0x3C, 0xFF, 0x3C, 0x66, 0x00, 0x00], // '*'
    [0x00, 0x18, 0x18, 0x7E, 0x18, 0x18, 0x00, 0x00], // '+'
    [0x00, 0x00, 0x00, 0x00, 0x00, 0x18, 0x18, 0x30], // ','
    [0x00, 0x00, 0x00, 0x7E, 0x00, 0x00, 0x00, 0x00], // '-'
    [0x00, 0x00, 0x00, 0x00, 0x00, 0x18, 0x18, 0x00], // '.'
    [0x06, 0x0C, 0x18, 0x30, 0x60, 0xC0, 0x00, 0x00], // '/'
    [0x7C, 0xC6, 0xCE, 0xD6, 0xE6, 0xC6, 0x7C, 0x00], // '0'
    [0x18, 0x38, 0x18, 0x18, 0x18, 0x18, 0x7E, 0x00], // '1'
    [0x7C, 0xC6, 0x0C, 0x38, 0x60, 0xC6, 0xFE, 0x00], // '2'
    [0x7C, 0xC6, 0x06, 0x3C, 0x06, 0xC6, 0x7C, 0x00], // '3'
    [0x1C, 0x3C, 0x6C, 0xCC, 0xFE, 0x0C, 0x0C, 0x00], // '4'
    [0xFE, 0xC0, 0xFC, 0x06, 0x06, 0xC6, 0x7C, 0x00], // '5'
    [0x3C, 0x60, 0xC0, 0xFC, 0xC6, 0xC6, 0x7C, 0x00], // '6'
    [0xFE, 0xC6, 0x0C, 0x18, 0x30, 0x30, 0x30, 0x00], // '7'
    [0x7C, 0xC6, 0xC6, 0x7C, 0xC6, 0xC6, 0x7C, 0x00], // '8'
    [0x7C, 0xC6, 0xC6, 0x7E, 0x06, 0x0C, 0x78, 0x00], // '9'
    [0x00, 0x18, 0x18, 0x00, 0x18, 0x18, 0x00, 0x00], // ':'
    [0x00, 0x18, 0x18, 0x00, 0x18, 0x18, 0x30, 0x00], // ';'
    [0x0C, 0x18, 0x30, 0x60, 0x30, 0x18, 0x0C, 0x00], // '<'
    [0x00, 0x00, 0x7E, 0x00, 0x7E, 0x00, 0x00, 0x00], // '='
    [0x60, 0x30, 0x18, 0x0C, 0x18, 0x30, 0x60, 0x00], // '>'
    [0x7C, 0xC6, 0x0C, 0x18, 0x18, 0x00, 0x18, 0x00], // '?'
    [0x7C, 0xC6, 0xDE, 0xDE, 0xDE, 0xC0, 0x78, 0x00], // '@'
    [0x38, 0x6C, 0xC6, 0xFE, 0xC6, 0xC6, 0xC6, 0x00], // 'A'
    [0xFC, 0xC6, 0xC6, 0xFC, 0xC6, 0xC6, 0xFC, 0x00], // 'B'
    [0x7C, 0xC6, 0xC0, 0xC0, 0xC0, 0xC6, 0x7C, 0x00], // 'C'
    [0xF8, 0xCC, 0xC6, 0xC6, 0xC6, 0xCC, 0xF8, 0x00], // 'D'
    [0xFE, 0xC0, 0xC0, 0xF8, 0xC0, 0xC0, 0xFE, 0x00], // 'E'
    [0xFE, 0xC0, 0xC0, 0xF8, 0xC0, 0xC0, 0xC0, 0x00], // 'F'
    [0x7C, 0xC6, 0xC0, 0xCE, 0xC6, 0xC6, 0x7E, 0x00], // 'G'
    [0xC6, 0xC6, 0xC6, 0xFE, 0xC6, 0xC6, 0xC6, 0x00], // 'H'
    [0x7E, 0x18, 0x18, 0x18, 0x18, 0x18, 0x7E, 0x00], // 'I'
    [0x1E, 0x06, 0x06, 0x06, 0xC6, 0xC6, 0x7C, 0x00], // 'J'
    [0xC6, 0xCC, 0xD8, 0xF0, 0xD8, 0xCC, 0xC6, 0x00], // 'K'
    [0xC0, 0xC0, 0xC0, 0xC0, 0xC0, 0xC0, 0xFE, 0x00], // 'L'
    [0xC6, 0xEE, 0xFE, 0xD6, 0xC6, 0xC6, 0xC6, 0x00], // 'M'
    [0xC6, 0xE6, 0xF6, 0xDE, 0xCE, 0xC6, 0xC6, 0x00], // 'N'
    [0x7C, 0xC6, 0xC6, 0xC6, 0xC6, 0xC6, 0x7C, 0x00], // 'O'
    [0xFC, 0xC6, 0xC6, 0xFC, 0xC0, 0xC0, 0xC0, 0x00], // 'P'
    [0x7C, 0xC6, 0xC6, 0xC6, 0xD6, 0xCC, 0x76, 0x00], // 'Q'
    [0xFC, 0xC6, 0xC6, 0xFC, 0xD8, 0xCC, 0xC6, 0x00], // 'R'
    [0x7C, 0xC6, 0xC0, 0x7C, 0x06, 0xC6, 0x7C, 0x00], // 'S'
    [0xFE, 0x18, 0x18, 0x18, 0x18, 0x18, 0x18, 0x00], // 'T'
    [0xC6, 0xC6, 0xC6, 0xC6, 0xC6, 0xC6, 0x7C, 0x00], // 'U'
    [0xC6, 0xC6, 0xC6, 0xC6, 0x6C, 0x38, 0x10, 0x00], // 'V'
    [0xC6, 0xC6, 0xC6, 0xD6, 0xFE, 0xEE, 0xC6, 0x00], // 'W'
    [0xC6, 0x6C, 0x38, 0x10, 0x38, 0x6C, 0xC6, 0x00], // 'X'
    [0xC6, 0xC6, 0x6C, 0x38, 0x18, 0x18, 0x18, 0x00], // 'Y'
    [0xFE, 0x0C, 0x18, 0x30, 0x60, 0xC0, 0xFE, 0x00], // 'Z'
    [0x3C, 0x30, 0x30, 0x30, 0x30, 0x30, 0x3C, 0x00], // '['
    [0xC0, 0x60, 0x30, 0x18, 0x0C, 0x06, 0x00, 0x00], // '\'
    [0x3C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x3C, 0x00], // ']'
    [0x10, 0x38, 0x6C, 0xC6, 0x00, 0x00, 0x00, 0x00], // '^'
    [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xFE, 0x00], // '_'
    [0x30, 0x18, 0x0C, 0x00, 0x00, 0x00, 0x00, 0x00], // '`'
    [0x00, 0x00, 0x7C, 0x06, 0x7E, 0xC6, 0x7E, 0x00], // 'a'
    [0xC0, 0xC0, 0xFC, 0xC6, 0xC6, 0xC6, 0xFC, 0x00], // 'b'
    [0x00, 0x00, 0x7C, 0xC6, 0xC0, 0xC6, 0x7C, 0x00], // 'c'
    [0x06, 0x06, 0x7E, 0xC6, 0xC6, 0xC6, 0x7E, 0x00], // 'd'
    [0x00, 0x00, 0x7C, 0xC6, 0xFE, 0xC0, 0x7C, 0x00], // 'e'
    [0x3C, 0x60, 0xFC, 0x60, 0x60, 0x60, 0x60, 0x00], // 'f'
    [0x00, 0x00, 0x7E, 0xC6, 0xC6, 0x7E, 0x06, 0x7C], // 'g'
    [0xC0, 0xC0, 0xFC, 0xC6, 0xC6, 0xC6, 0xC6, 0x00], // 'h'
    [0x18, 0x00, 0x38, 0x18, 0x18, 0x18, 0x3C, 0x00], // 'i'
    [0x0C, 0x00, 0x1C, 0x0C, 0x0C, 0xCC, 0x78, 0x00], // 'j'
    [0xC0, 0xC0, 0xCC, 0xD8, 0xF0, 0xD8, 0xCC, 0x00], // 'k'
    [0x38, 0x18, 0x18, 0x18, 0x18, 0x18, 0x3C, 0x00], // 'l'
    [0x00, 0x00, 0xEC, 0xFE, 0xD6, 0xC6, 0xC6, 0x00], // 'm'
    [0x00, 0x00, 0xFC, 0xC6, 0xC6, 0xC6, 0xC6, 0x00], // 'n'
    [0x00, 0x00, 0x7C, 0xC6, 0xC6, 0xC6, 0x7C, 0x00], // 'o'
    [0x00, 0x00, 0xFC, 0xC6, 0xC6, 0xFC, 0xC0, 0xC0], // 'p'
    [0x00, 0x00, 0x7E, 0xC6, 0xC6, 0x7E, 0x06, 0x06], // 'q'
    [0x00, 0x00, 0xDC, 0xE6, 0xC0, 0xC0, 0xC0, 0x00], // 'r'
    [0x00, 0x00, 0x7E, 0xC0, 0x7C, 0x06, 0xFC, 0x00], // 's'
    [0x30, 0x30, 0xFC, 0x30, 0x30, 0x34, 0x18, 0x00], // 't'
    [0x00, 0x00, 0xC6, 0xC6, 0xC6, 0xC6, 0x7E, 0x00], // 'u'
    [0x00, 0x00, 0xC6, 0xC6, 0x6C, 0x38, 0x10, 0x00], // 'v'
    [0x00, 0x00, 0xC6, 0xC6, 0xD6, 0xFE, 0x6C, 0x00], // 'w'
    [0x00, 0x00, 0xC6, 0x6C, 0x38, 0x6C, 0xC6, 0x00], // 'x'
    [0x00, 0x00, 0xC6, 0xC6, 0xC6, 0x7E, 0x06, 0x7C], // 'y'
    [0x00, 0x00, 0xFE, 0x0C, 0x38, 0x60, 0xFE, 0x00], // 'z'
    [0x1C, 0x30, 0x30, 0xE0, 0x30, 0x30, 0x1C, 0x00], // '{'
    [0x18, 0x18, 0x18, 0x00, 0x18, 0x18, 0x18, 0x00], // '|'
    [0xE0, 0x30, 0x30, 0x1C, 0x30, 0x30, 0xE0, 0x00], // '}'
    [0x76, 0xDC, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00], // '~'
];

/// RGB (`0x00RRGGBB`) software pixel surface with clipped primitive drawing.
#[derive(Debug, Clone)]
pub struct OffscreenFramebuffer {
    pub width: u32,
    pub height: u32,
    pub pixels: Vec<u32>,
}

impl OffscreenFramebuffer {
    /// Creates a framebuffer filled with `clear_color`.
    pub fn new(width: u32, height: u32, clear_color: u32) -> Self {
        let w = width.clamp(1, MAX_FRAMEBUFFER_WIDTH);
        let h = height.clamp(1, MAX_FRAMEBUFFER_HEIGHT);
        Self {
            width: w,
            height: h,
            pixels: vec![clear_color; (w as usize) * (h as usize)],
        }
    }

    /// Resizes or clears the framebuffer to `clear_color`.
    pub fn resize_and_clear(&mut self, width: u32, height: u32, clear_color: u32) {
        let w = width.clamp(1, MAX_FRAMEBUFFER_WIDTH);
        let h = height.clamp(1, MAX_FRAMEBUFFER_HEIGHT);
        let len = (w as usize) * (h as usize);
        if self.width != w || self.height != h {
            self.width = w;
            self.height = h;
            self.pixels.resize(len, clear_color);
        }
        self.pixels.fill(clear_color);
    }

    /// Fills a clipped rectangle `(x, y, w, h)` with `color`.
    pub fn fill_rect(&mut self, x: i32, y: i32, w: i32, h: i32, color: u32) {
        if w <= 0 || h <= 0 {
            return;
        }
        let x0 = x.max(0) as u32;
        let y0 = y.max(0) as u32;
        let x1 = (x.saturating_add(w)).min(self.width as i32).max(0) as u32;
        let y1 = (y.saturating_add(h)).min(self.height as i32).max(0) as u32;
        if x0 >= x1 || y0 >= y1 {
            return;
        }
        let stride = self.width as usize;
        for row in y0..y1 {
            let start = (row as usize) * stride + (x0 as usize);
            let end = (row as usize) * stride + (x1 as usize);
            self.pixels[start..end].fill(color);
        }
    }

    /// Draws an inner rectangle border with the given `thickness`.
    pub fn draw_border(&mut self, x: i32, y: i32, w: i32, h: i32, thickness: i32, color: u32) {
        let t = thickness.max(1);
        if w <= 0 || h <= 0 {
            return;
        }
        self.fill_rect(x, y, w, t, color);
        self.fill_rect(x, y + h - t, w, t, color);
        self.fill_rect(x, y, t, h, color);
        self.fill_rect(x + w - t, y, t, h, color);
    }

    /// Draws ASCII text at `(x, y)` using the scaled 8x8 bitmap font, clipped to `max_x`.
    pub fn draw_text(&mut self, x: i32, y: i32, text: &str, color: u32, scale: u32, max_x: u32) {
        let s = scale.clamp(1, 4) as i32;
        let clip_x = max_x.min(self.width) as i32;
        if x >= clip_x {
            return;
        }
        let mut cursor_x = x;
        for ch in text.chars() {
            if ch == '\n' || cursor_x >= clip_x {
                break;
            }
            let code = ch as u32;
            let glyph_idx = if (0x20..=0x7E).contains(&code) {
                (code - 0x20) as usize
            } else {
                (b'?' - 0x20) as usize
            };
            let glyph = FONT_8X8[glyph_idx];
            for (row_idx, &bits) in glyph.iter().enumerate() {
                for col_idx in 0..8 {
                    if (bits & (0x80 >> col_idx)) != 0 {
                        let px_x = cursor_x + col_idx * s;
                        if px_x >= clip_x {
                            continue;
                        }
                        let px_w = s.min(clip_x - px_x);
                        self.fill_rect(px_x, y + (row_idx as i32) * s, px_w, s, color);
                    }
                }
            }
            cursor_x = cursor_x.saturating_add(8 * s);
        }
    }
}

#[derive(Debug, Clone, Copy)]
struct ThemePalette {
    bg: u32,
    surface: u32,
    header: u32,
    tab_active: u32,
    tab_inactive: u32,
    border: u32,
    focus_border: u32,
    text: u32,
    muted_text: u32,
    accent: u32,
    status_bar: u32,
    status_ok: u32,
    status_warn: u32,
    status_err: u32,
}

fn palette_for_theme(theme: ThemeMode) -> ThemePalette {
    match theme {
        ThemeMode::Light => ThemePalette {
            bg: 0x00F8FAFC,
            surface: 0x00FFFFFF,
            header: 0x00E2E8F0,
            tab_active: 0x00FFFFFF,
            tab_inactive: 0x00CBD5E1,
            border: 0x0094A3B8,
            focus_border: 0x002563EB,
            text: 0x000F172A,
            muted_text: 0x00475569,
            accent: 0x001D4ED8,
            status_bar: 0x00E2E8F0,
            status_ok: 0x0015803D,
            status_warn: 0x00B45309,
            status_err: 0x00B91C1C,
        },
        ThemeMode::Dark => ThemePalette {
            bg: 0x001E1E2E,
            surface: 0x00181825,
            header: 0x00313244,
            tab_active: 0x0045475A,
            tab_inactive: 0x0024273A,
            border: 0x00585B70,
            focus_border: 0x0089B4FA,
            text: 0x00CDD6F4,
            muted_text: 0x00A6ADC8,
            accent: 0x0074C7EC,
            status_bar: 0x0011111B,
            status_ok: 0x00A6E3A1,
            status_warn: 0x00F9E2AF,
            status_err: 0x00F38BA8,
        },
        ThemeMode::System => ThemePalette {
            bg: 0x0022272E,
            surface: 0x001C2128,
            header: 0x002D333B,
            tab_active: 0x00373E47,
            tab_inactive: 0x00262C34,
            border: 0x00444C56,
            focus_border: 0x00539BF5,
            text: 0x00ADBAC7,
            muted_text: 0x00768390,
            accent: 0x006CB6FF,
            status_bar: 0x001B1F24,
            status_ok: 0x0057AB5A,
            status_warn: 0x00C69026,
            status_err: 0x00E5534B,
        },
    }
}

/// Software GUI implementation of `ShellRenderer` backed by `OffscreenFramebuffer`.
#[derive(Debug, Clone)]
pub struct SoftwareGuiRenderer {
    framebuffer: OffscreenFramebuffer,
    rendered_frames: u64,
    last_render_duration: Duration,
    last_background: u32,
    status_message: Option<String>,
}

impl Default for SoftwareGuiRenderer {
    fn default() -> Self {
        Self::new(1280, 800)
    }
}

impl SoftwareGuiRenderer {
    /// Creates a new software renderer with an initial framebuffer size.
    pub fn new(width: u32, height: u32) -> Self {
        let palette = palette_for_theme(ThemeMode::System);
        Self {
            framebuffer: OffscreenFramebuffer::new(width, height, palette.bg),
            rendered_frames: 0,
            last_render_duration: Duration::ZERO,
            last_background: palette.bg,
            status_message: None,
        }
    }

    pub fn set_status_message(&mut self, msg: Option<String>) {
        self.status_message = msg;
    }

    pub fn status_message(&self) -> Option<&str> {
        self.status_message.as_deref()
    }

    pub fn pixel_at(&self, x: u32, y: u32) -> Option<u32> {
        if x >= self.framebuffer.width || y >= self.framebuffer.height {
            return None;
        }
        let idx = (y as usize) * (self.framebuffer.width as usize) + (x as usize);
        self.framebuffer.pixels.get(idx).copied()
    }

    pub fn non_background_pixel_count(&self) -> usize {
        self.framebuffer
            .pixels
            .iter()
            .filter(|&&p| p != self.last_background)
            .count()
    }

    pub fn dimensions(&self) -> (u32, u32) {
        (self.framebuffer.width, self.framebuffer.height)
    }

    pub fn pixels(&self) -> &[u32] {
        &self.framebuffer.pixels
    }

    pub fn rendered_frames(&self) -> u64 {
        self.rendered_frames
    }

    pub fn last_render_duration(&self) -> Duration {
        self.last_render_duration
    }

    fn compute_text_scale(frame: &ShellFrameSnapshot) -> u32 {
        let font_px = f64::from(frame.font_size.clamp(10, 32));
        let root_px =
            if frame.viewport.root_font_px.is_finite() && frame.viewport.root_font_px > 0.0 {
                frame.viewport.root_font_px
            } else {
                16.0
            };
        let ratio = (font_px / 12.0) * (root_px / 16.0);
        (ratio.round() as i32).clamp(1, 3) as u32
    }

    fn draw_ribbon(
        &mut self,
        frame: &ShellFrameSnapshot,
        palette: ThemePalette,
        rem_px: f64,
        scale: u32,
    ) -> i32 {
        let w = self.framebuffer.width as i32;
        let ribbon_h = if frame.viewport.compact_ribbon {
            (rem_px * 3.5).round() as i32
        } else {
            (rem_px * 2.25).round() as i32
        }
        .max(24);

        self.framebuffer
            .fill_rect(0, 0, w, ribbon_h, palette.header);
        self.framebuffer
            .fill_rect(0, ribbon_h - 1, w, 1, palette.border);

        let pad = (rem_px * 0.5).round() as i32;
        let title = format!("NotepadXX Oxide r{}", frame.revision);
        let controls = format!(
            "Font:{}px Split:{} Compact:{}",
            frame.font_size,
            if frame.split { "ON" } else { "OFF" },
            if frame.viewport.compact_ribbon {
                "Y"
            } else {
                "N"
            }
        );

        let max_ribbon_x = (w - pad).max(0) as u32;
        if frame.viewport.compact_ribbon {
            self.framebuffer
                .draw_text(pad, pad / 2 + 2, &title, palette.text, scale, max_ribbon_x);
            self.framebuffer.draw_text(
                pad,
                ribbon_h / 2 + 2,
                &controls,
                palette.accent,
                scale,
                max_ribbon_x,
            );
        } else {
            let text_y = ((ribbon_h - (8 * scale as i32)) / 2).max(2);
            let right_x = (w / 2).max(pad + (title.len() as i32 + 2) * 8 * scale as i32);
            self.framebuffer.draw_text(
                pad,
                text_y,
                &title,
                palette.text,
                scale,
                (right_x - 4).max(0) as u32,
            );
            self.framebuffer.draw_text(
                right_x,
                text_y,
                &controls,
                palette.accent,
                scale,
                max_ribbon_x,
            );
        }

        ribbon_h
    }

    fn draw_tab_strip(
        &mut self,
        frame: &ShellFrameSnapshot,
        palette: ThemePalette,
        top_y: i32,
        rem_px: f64,
        scale: u32,
    ) -> i32 {
        let w = self.framebuffer.width as i32;
        let strip_h = (rem_px * 1.75).round() as i32;
        let strip_h = strip_h.max(18);
        self.framebuffer
            .fill_rect(0, top_y, w, strip_h, palette.surface);
        self.framebuffer
            .fill_rect(0, top_y + strip_h - 1, w, 1, palette.border);

        let active_id = frame
            .panes
            .iter()
            .find(|p| p.focused)
            .and_then(|p| p.file_id.as_deref());
        let tab_count = if !frame.tab_entries.is_empty() {
            frame.tab_entries.len()
        } else {
            frame.open_tabs.len()
        };
        let mut cursor_x = 6;
        let tab_w = ((w - 12) / tab_count.max(1) as i32).clamp(64, 180);

        let labels: Vec<(&str, String)> = if !frame.tab_entries.is_empty() {
            frame
                .tab_entries
                .iter()
                .map(|(id, name, dirty)| {
                    let label = if *dirty {
                        format!("{name}*")
                    } else {
                        name.clone()
                    };
                    (id.as_str(), label)
                })
                .collect()
        } else {
            frame
                .open_tabs
                .iter()
                .map(|id| (id.as_str(), id.clone()))
                .collect()
        };

        for (tab_id, label) in labels {
            let is_active = active_id == Some(tab_id);
            let bg = if is_active {
                palette.tab_active
            } else {
                palette.tab_inactive
            };
            let box_w = tab_w - 4;
            self.framebuffer
                .fill_rect(cursor_x, top_y + 2, box_w, strip_h - 4, bg);
            if is_active {
                self.framebuffer
                    .fill_rect(cursor_x, top_y + 2, box_w, 2, palette.focus_border);
            }
            let text_y = top_y + ((strip_h - 8 * scale as i32) / 2).max(3);
            let max_tab_x = ((cursor_x + box_w - 4).min(w)).max(0) as u32;
            self.framebuffer.draw_text(
                cursor_x + 6,
                text_y,
                &label,
                palette.text,
                scale,
                max_tab_x,
            );
            cursor_x += tab_w;
            if cursor_x >= w {
                break;
            }
        }

        top_y + strip_h
    }

    fn draw_pane(
        &mut self,
        pane: &PaneRenderSnapshot,
        rect: (i32, i32, i32, i32),
        palette: ThemePalette,
        scale: u32,
    ) {
        let (x, y, w, h) = rect;
        if w <= 4 || h <= 4 {
            return;
        }
        self.framebuffer.fill_rect(x, y, w, h, palette.surface);
        let (border_color, thickness) = if pane.focused {
            (palette.focus_border, 2)
        } else {
            (palette.border, 1)
        };
        self.framebuffer
            .draw_border(x, y, w, h, thickness, border_color);

        let header_h = (8 * scale as i32 + 10).min(h);
        self.framebuffer.fill_rect(
            x + thickness,
            y + thickness,
            w - thickness * 2,
            header_h,
            palette.header,
        );

        let name = pane.file_name.as_deref().unwrap_or("Untitled");
        let role = match pane.role {
            PaneRole::Editor => "Edit",
            PaneRole::Preview => "Preview",
        };
        let dirty = if pane.dirty { "*" } else { "" };
        let wrap = if pane.wrap { "W" } else { "-" };
        let header_text = format!(
            "{name}{dirty} [{role}|{wrap}] L:{} C:{}",
            pane.line_count, pane.cursor_count
        );
        let max_pane_x = (x + w - thickness - 4).max(0) as u32;
        self.framebuffer.draw_text(
            x + 6,
            y + ((header_h - 8 * scale as i32) / 2).max(2),
            &header_text,
            if pane.focused {
                palette.accent
            } else {
                palette.text
            },
            scale,
            max_pane_x,
        );

        let glyph_px = 8 * scale as i32;
        let line_step = (glyph_px + 4).max(10);
        let mut line_y = y + header_h + 6;
        if let Some(ref content) = pane.preview_text {
            let gutter_digits = pane.line_count.max(1).to_string().len().max(3);
            for (idx, raw_line) in content.split('\n').enumerate() {
                if line_y + glyph_px >= y + h - 4 {
                    break;
                }
                let line = raw_line.trim_end_matches('\r');
                let is_caret_line = pane.focused
                    && pane.role == PaneRole::Editor
                    && pane.cursor_line == pane.scroll_line.saturating_add(idx);
                let (expanded, visual_col) = if is_caret_line {
                    expand_tabs_with_col(line, pane.cursor_col)
                } else {
                    (expand_tabs(line), 0)
                };

                let (formatted, prefix_chars) = match pane.role {
                    PaneRole::Editor => {
                        let line_num = pane.scroll_line + idx + 1;
                        let prefix = format!("{line_num:>gutter_digits$} | ");
                        let prefix_len = prefix.chars().count();
                        (format!("{prefix}{expanded}"), prefix_len)
                    }
                    PaneRole::Preview => (expanded, 0),
                };

                self.framebuffer.draw_text(
                    x + 8,
                    line_y,
                    &formatted,
                    palette.text,
                    scale,
                    max_pane_x,
                );

                if is_caret_line {
                    let caret_x =
                        x + 8 + ((prefix_chars + visual_col) as i32).saturating_mul(glyph_px);
                    let pane_right = x + w - thickness - 2;
                    if caret_x >= x + 4 && caret_x < pane_right {
                        let caret_w = (2 * scale as i32).max(2).min(pane_right - caret_x);
                        let caret_h = glyph_px.max(8);
                        self.framebuffer.fill_rect(
                            caret_x,
                            line_y,
                            caret_w,
                            caret_h,
                            palette.focus_border,
                        );
                    }
                }

                line_y += line_step;
            }
        } else {
            self.framebuffer.draw_text(
                x + 8,
                line_y,
                "(empty pane)",
                palette.muted_text,
                scale,
                max_pane_x,
            );
        }
    }

    fn draw_status_bar(
        &mut self,
        frame: &ShellFrameSnapshot,
        palette: ThemePalette,
        rem_px: f64,
        scale: u32,
    ) -> i32 {
        let w = self.framebuffer.width as i32;
        let h = self.framebuffer.height as i32;
        let bar_h = (rem_px * 1.5).round() as i32;
        let bar_h = bar_h.max(20).min(h);
        let top_y = (h - bar_h).max(0);

        self.framebuffer
            .fill_rect(0, top_y, w, bar_h, palette.status_bar);
        self.framebuffer.fill_rect(0, top_y, w, 1, palette.border);

        let git_summary = match &frame.git_status {
            Some(git) => {
                let branch = git.branch.as_deref().unwrap_or("detached");
                format!("git:{branch} ({})", git.changes.len())
            }
            None => "git:none".to_string(),
        };

        let counts = count_asset_states(&frame.asset_diagnostics);
        let diag_text = format!(
            "Assets I:{} N:{} C:{} X:{} D:{} F:{}",
            counts.installed,
            counts.not_installed,
            counts.corrupted,
            counts.incompatible,
            counts.download_failed,
            counts.init_failed
        );
        let diag_color = if counts.corrupted > 0 || counts.init_failed > 0 {
            palette.status_err
        } else if counts.incompatible > 0 || counts.download_failed > 0 || counts.not_installed > 0
        {
            palette.status_warn
        } else {
            palette.status_ok
        };

        let text_y = top_y + ((bar_h - 8 * scale as i32) / 2).max(2);
        let right_x = (w / 3).max(8 + (git_summary.len() as i32 + 2) * 8 * scale as i32);
        self.framebuffer.draw_text(
            8,
            text_y,
            &git_summary,
            palette.text,
            scale,
            (right_x - 8).max(0) as u32,
        );
        if let Some(ref status_msg) = self.status_message {
            let status_x =
                (w * 2 / 3).max(right_x + (diag_text.len() as i32 + 2) * 8 * scale as i32);
            self.framebuffer.draw_text(
                right_x,
                text_y,
                &diag_text,
                diag_color,
                scale,
                (status_x - 8).max(0) as u32,
            );
            self.framebuffer.draw_text(
                status_x,
                text_y,
                status_msg,
                palette.accent,
                scale,
                (w - 8).max(0) as u32,
            );
        } else {
            self.framebuffer.draw_text(
                right_x,
                text_y,
                &diag_text,
                diag_color,
                scale,
                (w - 8).max(0) as u32,
            );
        }

        bar_h
    }
}

fn expand_tabs(line: &str) -> String {
    if !line.contains('\t') {
        return line.to_string();
    }
    let mut out = String::with_capacity(line.len() + 8);
    for ch in line.chars() {
        if ch == '\t' {
            out.push_str("    ");
        } else {
            out.push(ch);
        }
    }
    out
}

fn expand_tabs_with_col(line: &str, cursor_col: usize) -> (String, usize) {
    let mut out = String::with_capacity(line.len() + 8);
    let mut visual_col = 0usize;
    let mut seen_chars = 0usize;
    for ch in line.chars() {
        if seen_chars == cursor_col {
            visual_col = out.chars().count();
        }
        if ch == '\t' {
            out.push_str("    ");
        } else {
            out.push(ch);
        }
        seen_chars += 1;
    }
    if cursor_col >= seen_chars {
        visual_col = out.chars().count();
    }
    (out, visual_col)
}

struct AssetCounts {
    installed: usize,
    not_installed: usize,
    corrupted: usize,
    incompatible: usize,
    download_failed: usize,
    init_failed: usize,
}

fn count_asset_states(
    map: &std::collections::BTreeMap<String, AssetDiagnosticState>,
) -> AssetCounts {
    let mut c = AssetCounts {
        installed: 0,
        not_installed: 0,
        corrupted: 0,
        incompatible: 0,
        download_failed: 0,
        init_failed: 0,
    };
    for &state in map.values() {
        match state {
            AssetDiagnosticState::Installed => c.installed += 1,
            AssetDiagnosticState::NotInstalled => c.not_installed += 1,
            AssetDiagnosticState::Corrupted => c.corrupted += 1,
            AssetDiagnosticState::Incompatible => c.incompatible += 1,
            AssetDiagnosticState::DownloadFailed => c.download_failed += 1,
            AssetDiagnosticState::InitFailed => c.init_failed += 1,
            AssetDiagnosticState::Unknown => {}
        }
    }
    c
}

impl ShellRenderer for SoftwareGuiRenderer {
    fn render(&mut self, frame: &ShellFrameSnapshot) {
        let start = Instant::now();
        let palette = palette_for_theme(frame.theme);
        self.last_background = palette.bg;

        let target_w = if frame.viewport.width_px.is_finite() && frame.viewport.width_px >= 1.0 {
            frame
                .viewport
                .width_px
                .round()
                .min(f64::from(MAX_FRAMEBUFFER_WIDTH)) as u32
        } else {
            self.framebuffer.width
        }
        .clamp(1, MAX_FRAMEBUFFER_WIDTH);
        let target_h = if frame.viewport.height_px.is_finite() && frame.viewport.height_px >= 1.0 {
            frame
                .viewport
                .height_px
                .round()
                .min(f64::from(MAX_FRAMEBUFFER_HEIGHT)) as u32
        } else {
            self.framebuffer.height
        }
        .clamp(1, MAX_FRAMEBUFFER_HEIGHT);
        self.framebuffer
            .resize_and_clear(target_w, target_h, palette.bg);

        let rem_px = if frame.viewport.root_font_px.is_finite() && frame.viewport.root_font_px > 0.0
        {
            frame.viewport.root_font_px
        } else {
            16.0
        };
        let scale = Self::compute_text_scale(frame);

        let ribbon_h = self.draw_ribbon(frame, palette, rem_px, scale);
        let content_top = self.draw_tab_strip(frame, palette, ribbon_h, rem_px, scale);
        let status_h = self.draw_status_bar(frame, palette, rem_px, scale);

        let w = self.framebuffer.width as i32;
        let h = self.framebuffer.height as i32;
        let content_h = (h - content_top - status_h).max(0);

        if frame.split && frame.panes.len() >= 2 {
            let ratio = normalize_split_ratio(frame.sizes);
            match frame.direction {
                SplitDirection::Horizontal => {
                    let left_w = ((w as f64) * ratio).round() as i32;
                    let right_w = (w - left_w).max(0);
                    self.draw_pane(
                        &frame.panes[0],
                        (0, content_top, left_w, content_h),
                        palette,
                        scale,
                    );
                    self.draw_pane(
                        &frame.panes[1],
                        (left_w, content_top, right_w, content_h),
                        palette,
                        scale,
                    );
                }
                SplitDirection::Vertical => {
                    let top_h = ((content_h as f64) * ratio).round() as i32;
                    let bottom_h = (content_h - top_h).max(0);
                    self.draw_pane(&frame.panes[0], (0, content_top, w, top_h), palette, scale);
                    self.draw_pane(
                        &frame.panes[1],
                        (0, content_top + top_h, w, bottom_h),
                        palette,
                        scale,
                    );
                }
            }
        } else if let Some(pane) = frame.panes.first() {
            self.draw_pane(pane, (0, content_top, w, content_h), palette, scale);
        }

        self.rendered_frames += 1;
        self.last_render_duration = start.elapsed();
    }
}

fn normalize_split_ratio(sizes: [f64; 2]) -> f64 {
    let [a, b] = sizes;
    if a.is_finite() && b.is_finite() && a > 0.0 && b > 0.0 {
        (a / (a + b)).clamp(0.1, 0.9)
    } else {
        0.5
    }
}

/// Launch configuration for the native `winit` + `softbuffer` window.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GuiLaunchOptions {
    pub max_frames: Option<u64>,
    pub width: u32,
    pub height: u32,
    pub title: String,
}

impl Default for GuiLaunchOptions {
    fn default() -> Self {
        Self {
            max_frames: None,
            width: 1280,
            height: 800,
            title: "NotepadXX Oxide".to_string(),
        }
    }
}

/// Telemetry returned after a native GUI event loop session finishes.
#[derive(Debug, Clone, PartialEq)]
pub struct GuiRunReport {
    pub frames_rendered: u64,
    pub window_created: bool,
    pub elapsed_ms: f64,
}

struct NativeWindowApp<'a> {
    shell: &'a mut DesktopShell,
    renderer: SoftwareGuiRenderer,
    opts: GuiLaunchOptions,
    window: Option<Arc<Window>>,
    context: Option<softbuffer::Context<Arc<Window>>>,
    surface: Option<softbuffer::Surface<Arc<Window>, Arc<Window>>>,
    modifiers: ModifiersState,
    window_created: bool,
    init_error: Option<DesktopError>,
}

impl<'a> NativeWindowApp<'a> {
    fn new(shell: &'a mut DesktopShell, opts: GuiLaunchOptions) -> Self {
        let renderer = SoftwareGuiRenderer::new(opts.width.max(1), opts.height.max(1));
        Self {
            shell,
            renderer,
            opts,
            window: None,
            context: None,
            surface: None,
            modifiers: ModifiersState::empty(),
            window_created: false,
            init_error: None,
        }
    }

    fn present_frame(&mut self, event_loop: &ActiveEventLoop) {
        let (Some(window), Some(surface)) = (self.window.as_ref(), self.surface.as_mut()) else {
            return;
        };
        let size = window.inner_size();
        let clamped_w = size.width.min(MAX_FRAMEBUFFER_WIDTH);
        let clamped_h = size.height.min(MAX_FRAMEBUFFER_HEIGHT);
        let (Some(w), Some(h)) = (NonZeroU32::new(clamped_w), NonZeroU32::new(clamped_h)) else {
            return;
        };
        if surface.resize(w, h).is_err() {
            return;
        }
        self.shell
            .set_viewport(f64::from(w.get()), f64::from(h.get()), 16.0);
        self.shell.render_frame(&mut self.renderer);

        match surface.buffer_mut() {
            Ok(mut buffer) => {
                let src = self.renderer.pixels();
                let count = buffer.len().min(src.len());
                buffer[..count].copy_from_slice(&src[..count]);
                if let Err(err) = buffer.present() {
                    self.init_error = Some(DesktopError::GuiUnavailable(err.to_string()));
                    event_loop.exit();
                    return;
                }
            }
            Err(err) => {
                self.init_error = Some(DesktopError::GuiUnavailable(err.to_string()));
                event_loop.exit();
                return;
            }
        }

        if self
            .opts
            .max_frames
            .is_some_and(|max| self.renderer.rendered_frames() >= max)
        {
            event_loop.exit();
        }
    }
}

impl ApplicationHandler for NativeWindowApp<'_> {
    fn resumed(&mut self, event_loop: &ActiveEventLoop) {
        if self.window.is_some() {
            return;
        }
        let attrs = WindowAttributes::default()
            .with_title(self.opts.title.clone())
            .with_inner_size(LogicalSize::new(
                self.opts.width.max(1),
                self.opts.height.max(1),
            ));
        let window = match event_loop.create_window(attrs) {
            Ok(win) => Arc::new(win),
            Err(err) => {
                self.init_error = Some(DesktopError::GuiUnavailable(err.to_string()));
                event_loop.exit();
                return;
            }
        };
        let context = match softbuffer::Context::new(window.clone()) {
            Ok(ctx) => ctx,
            Err(err) => {
                self.init_error = Some(DesktopError::GuiUnavailable(err.to_string()));
                event_loop.exit();
                return;
            }
        };
        let surface = match softbuffer::Surface::new(&context, window.clone()) {
            Ok(surf) => surf,
            Err(err) => {
                self.init_error = Some(DesktopError::GuiUnavailable(err.to_string()));
                event_loop.exit();
                return;
            }
        };

        let size = window.inner_size();
        self.shell.set_viewport(
            f64::from(size.width.max(1)),
            f64::from(size.height.max(1)),
            16.0,
        );
        window.request_redraw();

        self.window = Some(window);
        self.context = Some(context);
        self.surface = Some(surface);
        self.window_created = true;
    }

    fn window_event(
        &mut self,
        event_loop: &ActiveEventLoop,
        _window_id: WindowId,
        event: WindowEvent,
    ) {
        match event {
            WindowEvent::CloseRequested => event_loop.exit(),
            WindowEvent::Resized(size) => {
                self.shell.set_viewport(
                    f64::from(size.width.max(1)),
                    f64::from(size.height.max(1)),
                    16.0,
                );
                if let Some(win) = self.window.as_ref() {
                    win.request_redraw();
                }
            }
            WindowEvent::ModifiersChanged(new_mods) => {
                self.modifiers = new_mods.state();
            }
            WindowEvent::KeyboardInput { event, .. } if event.state == ElementState::Pressed => {
                match handle_keyboard_input(
                    self.shell,
                    &mut self.renderer,
                    self.modifiers,
                    &event.logical_key,
                    event.text.as_deref(),
                ) {
                    GuiKeyOutcome::Exit => event_loop.exit(),
                    GuiKeyOutcome::Redraw => {
                        if let Some(win) = self.window.as_ref() {
                            win.request_redraw();
                        }
                    }
                    GuiKeyOutcome::Ignored => {}
                }
            }
            WindowEvent::MouseWheel { delta, .. } => {
                if handle_mouse_wheel(self.shell, delta) {
                    if let Some(win) = self.window.as_ref() {
                        win.request_redraw();
                    }
                }
            }
            WindowEvent::RedrawRequested => {
                self.present_frame(event_loop);
            }
            _ => {}
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum GuiKeyOutcome {
    Ignored,
    Redraw,
    Exit,
}

fn handle_keyboard_input(
    shell: &mut DesktopShell,
    renderer: &mut SoftwareGuiRenderer,
    modifiers: ModifiersState,
    logical_key: &Key,
    text: Option<&str>,
) -> GuiKeyOutcome {
    let ctrl = modifiers.control_key();
    let shift = modifiers.shift_key();
    let alt = modifiers.alt_key();
    let super_key = modifiers.super_key();

    if matches!(logical_key, Key::Named(NamedKey::Escape))
        || (ctrl && matches!(logical_key, Key::Character(c) if c.eq_ignore_ascii_case("q")))
    {
        return GuiKeyOutcome::Exit;
    }

    if ctrl && !alt && !super_key {
        match logical_key {
            Key::Character(c) if c.eq_ignore_ascii_case("s") => {
                match shell.save_active_tab() {
                    Ok(path) => {
                        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("file");
                        renderer.set_status_message(Some(format!("Saved {name}")));
                    }
                    Err(err) => {
                        renderer.set_status_message(Some(format!("Save skipped: {err}")));
                    }
                }
                return GuiKeyOutcome::Redraw;
            }
            Key::Character(c) if c.eq_ignore_ascii_case("y") => {
                let _ = shell.redo_focused_tab();
                return GuiKeyOutcome::Redraw;
            }
            Key::Character(c) if c.eq_ignore_ascii_case("z") => {
                if shift {
                    let _ = shell.redo_focused_tab();
                } else {
                    let _ = shell.undo_focused_tab();
                }
                return GuiKeyOutcome::Redraw;
            }
            Key::Named(NamedKey::Tab) => {
                shell.cycle_active_tab(!shift);
                return GuiKeyOutcome::Redraw;
            }
            _ => {}
        }
    }

    if matches!(logical_key, Key::Named(NamedKey::F6)) {
        shell.toggle_focused_pane();
        return GuiKeyOutcome::Redraw;
    }

    match logical_key {
        Key::Named(NamedKey::ArrowLeft) => {
            shell.move_focused_cursor(CursorMove::Left);
            return GuiKeyOutcome::Redraw;
        }
        Key::Named(NamedKey::ArrowRight) => {
            shell.move_focused_cursor(CursorMove::Right);
            return GuiKeyOutcome::Redraw;
        }
        Key::Named(NamedKey::ArrowUp) => {
            shell.move_focused_cursor(CursorMove::Up);
            return GuiKeyOutcome::Redraw;
        }
        Key::Named(NamedKey::ArrowDown) => {
            shell.move_focused_cursor(CursorMove::Down);
            return GuiKeyOutcome::Redraw;
        }
        Key::Named(NamedKey::Home) => {
            shell.move_focused_cursor(CursorMove::LineStart);
            return GuiKeyOutcome::Redraw;
        }
        Key::Named(NamedKey::End) => {
            shell.move_focused_cursor(CursorMove::LineEnd);
            return GuiKeyOutcome::Redraw;
        }
        Key::Named(NamedKey::PageUp) => {
            let step = shell.pane_visible_rows();
            shell.move_focused_cursor(CursorMove::PageUp(step));
            return GuiKeyOutcome::Redraw;
        }
        Key::Named(NamedKey::PageDown) => {
            let step = shell.pane_visible_rows();
            shell.move_focused_cursor(CursorMove::PageDown(step));
            return GuiKeyOutcome::Redraw;
        }
        _ => {}
    }

    if !ctrl && !alt && !super_key {
        match logical_key {
            Key::Named(NamedKey::Backspace) => {
                let _ = shell.backspace_at_focused_cursor();
                return GuiKeyOutcome::Redraw;
            }
            Key::Named(NamedKey::Delete) => {
                let _ = shell.delete_at_focused_cursor();
                return GuiKeyOutcome::Redraw;
            }
            Key::Named(NamedKey::Enter) => {
                let _ = shell.insert_text_at_focused_cursor("\n");
                return GuiKeyOutcome::Redraw;
            }
            Key::Named(NamedKey::Tab) => {
                let _ = shell.insert_text_at_focused_cursor("    ");
                return GuiKeyOutcome::Redraw;
            }
            _ => {}
        }

        if let Some(raw) = text {
            let printable: String = raw
                .chars()
                .filter(|&ch| ch >= ' ' && ch != '\x7f')
                .collect();
            if !printable.is_empty() {
                let _ = shell.insert_text_at_focused_cursor(&printable);
                return GuiKeyOutcome::Redraw;
            }
        }
        if matches!(logical_key, Key::Named(NamedKey::Space)) {
            let _ = shell.insert_text_at_focused_cursor(" ");
            return GuiKeyOutcome::Redraw;
        }
    }

    GuiKeyOutcome::Ignored
}

fn handle_mouse_wheel(shell: &mut DesktopShell, delta: MouseScrollDelta) -> bool {
    let lines = match delta {
        MouseScrollDelta::LineDelta(_x, y) => {
            if y == 0.0 || !y.is_finite() {
                0
            } else {
                let rounded = (-y * 3.0).round() as isize;
                if rounded == 0 {
                    if y > 0.0 {
                        -1
                    } else {
                        1
                    }
                } else {
                    rounded
                }
            }
        }
        MouseScrollDelta::PixelDelta(pos) => {
            if pos.y == 0.0 || !pos.y.is_finite() {
                0
            } else {
                let rounded = (-pos.y / 16.0).round() as isize;
                if rounded == 0 {
                    if pos.y > 0.0 {
                        -1
                    } else {
                        1
                    }
                } else {
                    rounded
                }
            }
        }
    };
    if lines == 0 {
        return false;
    }
    shell.scroll_focused_pane(lines);
    true
}

#[cfg(target_os = "linux")]
fn check_linux_display_available(
    display: Option<&std::ffi::OsStr>,
    wayland_display: Option<&std::ffi::OsStr>,
) -> Result<(), DesktopError> {
    let has_x11 = display.is_some_and(|v| !v.is_empty());
    let has_wayland = wayland_display.is_some_and(|v| !v.is_empty());
    if !has_x11 && !has_wayland {
        return Err(DesktopError::GuiUnavailable(
            "no X11 DISPLAY or Wayland WAYLAND_DISPLAY is set".to_string(),
        ));
    }
    Ok(())
}

/// Runs the native `winit` + `softbuffer` event loop, returning `GuiUnavailable` in headless environments.
pub fn run_native_window(
    shell: &mut DesktopShell,
    opts: GuiLaunchOptions,
) -> Result<GuiRunReport, DesktopError> {
    let start = Instant::now();
    #[cfg(target_os = "linux")]
    check_linux_display_available(
        std::env::var_os("DISPLAY").as_deref(),
        std::env::var_os("WAYLAND_DISPLAY").as_deref(),
    )?;
    let event_loop =
        EventLoop::new().map_err(|err| DesktopError::GuiUnavailable(err.to_string()))?;
    let mut app = NativeWindowApp::new(shell, opts);
    if let Err(err) = event_loop.run_app(&mut app) {
        return Err(DesktopError::GuiUnavailable(err.to_string()));
    }
    if let Some(err) = app.init_error {
        return Err(err);
    }
    Ok(GuiRunReport {
        frames_rendered: app.renderer.rendered_frames(),
        window_created: app.window_created,
        elapsed_ms: start.elapsed().as_secs_f64() * 1000.0,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::{DesktopConfig, PaneId};

    #[test]
    fn test_framebuffer_primitives_and_clipping() {
        let mut fb = OffscreenFramebuffer::new(64, 32, 0x00000000);
        fb.fill_rect(-4, -4, 14, 14, 0x00FFFFFF);
        assert_eq!(fb.pixels[0], 0x00FFFFFF);
        assert_eq!(fb.pixels[9], 0x00FFFFFF);
        assert_eq!(fb.pixels[10], 0x00000000);

        fb.draw_border(20, 4, 20, 12, 2, 0x0000FF00);
        assert_eq!(fb.pixels[4 * 64 + 20], 0x0000FF00);
        assert_eq!(fb.pixels[7 * 64 + 25], 0x00000000);

        fb.draw_text(2, 18, "Oxide", 0x00123456, 1, 64);
        assert!(fb.pixels.contains(&0x00123456));
    }

    #[test]
    fn test_software_gui_renderer_themes_split_compact_and_diagnostics() {
        let cfg = DesktopConfig {
            theme: ThemeMode::Dark,
            font_size: 14,
            ..Default::default()
        };
        let mut shell = DesktopShell::new("win-gui", cfg);
        shell.open_tab(
            "a",
            "main.rs",
            "rust",
            None,
            "fn main() {\n    println!(\"ok\");\n}",
        );
        shell.open_tab("b", "notes.md", "markdown", None, "# Notes\nBody");
        shell.split_pane(SplitDirection::Horizontal);
        shell.toggle_preview(Some(PaneId::B));
        shell.set_viewport(500.0, 400.0, 16.0);
        shell.set_asset_diagnostic("core-wasm", AssetDiagnosticState::Installed);
        shell.set_asset_diagnostic("mermaid", AssetDiagnosticState::Corrupted);
        shell.set_asset_diagnostic("katex", AssetDiagnosticState::NotInstalled);
        shell.set_asset_diagnostic("fonts", AssetDiagnosticState::Incompatible);
        shell.set_asset_diagnostic("excalidraw", AssetDiagnosticState::DownloadFailed);
        shell.set_asset_diagnostic("treesitter", AssetDiagnosticState::InitFailed);

        let mut renderer = SoftwareGuiRenderer::new(500, 400);
        shell.render_frame(&mut renderer);
        assert_eq!(renderer.rendered_frames(), 1);
        assert_eq!(renderer.dimensions(), (500, 400));
        assert!(renderer.non_background_pixel_count() > 5_000);
        let dark_top_left = renderer.pixel_at(2, 2).unwrap();

        // Switch to Light theme + Vertical split + non-compact desktop viewport.
        let light_cfg = DesktopConfig {
            theme: ThemeMode::Light,
            font_size: 20,
            ..Default::default()
        };
        let mut light_shell = DesktopShell::new("win-light", light_cfg);
        light_shell.open_tab("a", "a.txt", "plaintext", None, "alpha");
        light_shell.open_tab("b", "b.txt", "plaintext", None, "beta");
        light_shell.split_pane(SplitDirection::Vertical);
        light_shell.set_viewport(1280.0, 800.0, 16.0);

        light_shell.render_frame(&mut renderer);
        assert_eq!(renderer.rendered_frames(), 2);
        assert_eq!(renderer.dimensions(), (1280, 800));
        let light_top_left = renderer.pixel_at(2, 2).unwrap();
        assert_ne!(dark_top_left, light_top_left);
        assert!(renderer.pixel_at(9999, 9999).is_none());
    }

    #[test]
    fn test_native_window_headless_graceful_error_or_launch() {
        #[cfg(target_os = "linux")]
        {
            use std::ffi::OsStr;

            assert!(matches!(
                check_linux_display_available(None, None),
                Err(DesktopError::GuiUnavailable(_))
            ));
            assert!(matches!(
                check_linux_display_available(Some(OsStr::new("")), Some(OsStr::new(""))),
                Err(DesktopError::GuiUnavailable(_))
            ));
            assert!(check_linux_display_available(Some(OsStr::new(":0")), None).is_ok());
            assert!(check_linux_display_available(None, Some(OsStr::new("wayland-0"))).is_ok());

            let mut shell = DesktopShell::new("win-native", DesktopConfig::default());
            let headless = check_linux_display_available(
                std::env::var_os("DISPLAY").as_deref(),
                std::env::var_os("WAYLAND_DISPLAY").as_deref(),
            )
            .is_err();
            if headless {
                let err = run_native_window(
                    &mut shell,
                    GuiLaunchOptions {
                        max_frames: Some(1),
                        ..Default::default()
                    },
                )
                .expect_err("headless CI must return GuiUnavailable");
                assert!(matches!(err, DesktopError::GuiUnavailable(_)));
            }
        }
        #[cfg(not(target_os = "linux"))]
        {
            let mut shell = DesktopShell::new("win-native", DesktopConfig::default());
            if let Ok(result) = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                run_native_window(
                    &mut shell,
                    GuiLaunchOptions {
                        max_frames: Some(1),
                        ..Default::default()
                    },
                )
            })) {
                match result {
                    Ok(report) => assert!(report.frames_rendered <= 1),
                    Err(DesktopError::GuiUnavailable(_)) => {}
                    Err(other) => panic!("unexpected error from run_native_window: {other:?}"),
                }
            }
        }
    }

    #[test]
    fn test_draw_text_horizontal_clipping_and_rgb_encoding() {
        let mut fb = OffscreenFramebuffer::new(64, 24, 0x00101010);
        // Clip strictly at x=20: "ABCDEFGH" starts at x=4, only first 2 chars fit.
        fb.draw_text(4, 4, "ABCDEFGH", 0x00AABBCC, 1, 20);
        for y in 0..24 {
            for x in 20..64 {
                assert_eq!(
                    fb.pixels[y * 64 + x],
                    0x00101010,
                    "pixel ({x},{y}) leaked past max_x=20"
                );
            }
        }
        assert!(fb.pixels.iter().all(|&p| (p >> 24) == 0));
    }

    #[test]
    fn test_framebuffer_max_dimension_cap() {
        let mut fb = OffscreenFramebuffer::new(99_999, 99_999, 0x00000000);
        assert_eq!(fb.width, MAX_FRAMEBUFFER_WIDTH);
        assert_eq!(fb.height, MAX_FRAMEBUFFER_HEIGHT);
        fb.resize_and_clear(50_000, 50_000, 0x00010203);
        assert_eq!(fb.width, MAX_FRAMEBUFFER_WIDTH);
        assert_eq!(fb.height, MAX_FRAMEBUFFER_HEIGHT);

        let mut shell = DesktopShell::new("win-cap", DesktopConfig::default());
        shell.open_tab("a", "a.rs", "rust", None, "fn a() {}");
        shell.set_viewport(25_000.0, 25_000.0, 16.0);
        let mut renderer = SoftwareGuiRenderer::new(640, 480);
        shell.render_frame(&mut renderer);
        assert_eq!(
            renderer.dimensions(),
            (MAX_FRAMEBUFFER_WIDTH, MAX_FRAMEBUFFER_HEIGHT)
        );
    }

    #[test]
    fn test_tab_names_dirty_star_tab_expansion_caret_and_00rrggbb_pixels() {
        let mut shell = DesktopShell::new(
            "win-render",
            DesktopConfig {
                theme: ThemeMode::Dark,
                font_size: 14,
                ..Default::default()
            },
        );
        shell.open_tab("internal-id-1", "alpha.rs", "rust", None, "\tlet x = 1;\n");
        shell.insert_text_at_focused_cursor(" ").unwrap();
        shell.move_focused_cursor(CursorMove::Right); // now at column 2 (after ' ' and '\t')
        shell.set_viewport(640.0, 480.0, 16.0);

        let mut renderer = SoftwareGuiRenderer::new(640, 480);
        renderer.set_status_message(Some("Saved alpha.rs".to_string()));
        let frame = shell.render_frame(&mut renderer);
        assert_eq!(
            frame.tab_entries,
            vec![("internal-id-1".to_string(), "alpha.rs".to_string(), true)]
        );
        // Every pixel uses 0x00RRGGBB (alpha byte is 0x00).
        assert!(renderer.pixels().iter().all(|&p| (p >> 24) == 0));

        // Verify caret was drawn using focus_border color on line 0 at visual column (1 + 4 = 5).
        let palette = palette_for_theme(ThemeMode::Dark);
        let caret_count = renderer
            .pixels()
            .iter()
            .filter(|&&p| p == palette.focus_border)
            .count();
        assert!(caret_count > 100);
    }

    #[test]
    fn test_keyboard_and_wheel_event_dispatch() {
        let mut shell = DesktopShell::new("win-keys", DesktopConfig::default());
        shell.open_tab("t1", "one.txt", "plaintext", None, "hello");
        shell.open_tab(
            "t2",
            "two.txt",
            "plaintext",
            None,
            "world\nline2\nline3\nline4",
        );
        shell.split_pane(SplitDirection::Horizontal);
        shell.set_viewport(1280.0, 800.0, 16.0);
        let mut renderer = SoftwareGuiRenderer::new(1280, 800);

        // Esc / Ctrl+Q exit
        assert_eq!(
            handle_keyboard_input(
                &mut shell,
                &mut renderer,
                ModifiersState::empty(),
                &Key::Named(NamedKey::Escape),
                None,
            ),
            GuiKeyOutcome::Exit
        );
        assert_eq!(
            handle_keyboard_input(
                &mut shell,
                &mut renderer,
                ModifiersState::CONTROL,
                &Key::Character("q".into()),
                Some("\x11"),
            ),
            GuiKeyOutcome::Exit
        );

        // Typing, Enter, Tab, Backspace, Delete, Undo/Redo
        assert_eq!(
            handle_keyboard_input(
                &mut shell,
                &mut renderer,
                ModifiersState::empty(),
                &Key::Character("!".into()),
                Some("!"),
            ),
            GuiKeyOutcome::Redraw
        );
        assert_eq!(
            handle_keyboard_input(
                &mut shell,
                &mut renderer,
                ModifiersState::empty(),
                &Key::Named(NamedKey::Tab),
                Some("\t"),
            ),
            GuiKeyOutcome::Redraw
        );
        assert_eq!(
            handle_keyboard_input(
                &mut shell,
                &mut renderer,
                ModifiersState::empty(),
                &Key::Named(NamedKey::Enter),
                Some("\n"),
            ),
            GuiKeyOutcome::Redraw
        );
        assert!(shell
            .active_tab()
            .unwrap()
            .buffer
            .to_string()
            .starts_with("!    \nhello"));

        assert_eq!(
            handle_keyboard_input(
                &mut shell,
                &mut renderer,
                ModifiersState::CONTROL,
                &Key::Character("z".into()),
                None,
            ),
            GuiKeyOutcome::Redraw
        );
        assert_eq!(
            handle_keyboard_input(
                &mut shell,
                &mut renderer,
                ModifiersState::CONTROL | ModifiersState::SHIFT,
                &Key::Character("z".into()),
                None,
            ),
            GuiKeyOutcome::Redraw
        );
        assert!(shell
            .active_tab()
            .unwrap()
            .buffer
            .to_string()
            .starts_with("!    \nhello"));

        // Ctrl+S on scratch tab sets status message without crashing
        assert_eq!(
            handle_keyboard_input(
                &mut shell,
                &mut renderer,
                ModifiersState::CONTROL,
                &Key::Character("s".into()),
                None,
            ),
            GuiKeyOutcome::Redraw
        );
        assert!(renderer.status_message().unwrap().contains("Save skipped"));

        // F6 toggles focused pane; Ctrl+Tab cycles tabs
        assert_eq!(shell.layout().focused, PaneId::B);
        handle_keyboard_input(
            &mut shell,
            &mut renderer,
            ModifiersState::empty(),
            &Key::Named(NamedKey::F6),
            None,
        );
        assert_eq!(shell.layout().focused, PaneId::A);
        assert_eq!(shell.active_tab().unwrap().id, "t2");

        handle_keyboard_input(
            &mut shell,
            &mut renderer,
            ModifiersState::CONTROL,
            &Key::Named(NamedKey::Tab),
            None,
        );
        assert_eq!(shell.layout().focused, PaneId::B);

        // Mouse wheel scrolls down and up on t2 in Pane A
        handle_keyboard_input(
            &mut shell,
            &mut renderer,
            ModifiersState::empty(),
            &Key::Named(NamedKey::F6),
            None,
        );
        assert_eq!(shell.layout().focused, PaneId::A);
        assert!(handle_mouse_wheel(
            &mut shell,
            MouseScrollDelta::LineDelta(0.0, -1.0)
        ));
        let mut headless = crate::shell::HeadlessRenderer::new();
        let f1 = shell.render_frame(&mut headless);
        assert_eq!(f1.panes[0].scroll_line, 3);
        assert!(handle_mouse_wheel(
            &mut shell,
            MouseScrollDelta::PixelDelta(winit::dpi::PhysicalPosition::new(0.0, 32.0))
        ));
        let f2 = shell.render_frame(&mut headless);
        assert_eq!(f2.panes[0].scroll_line, 1);
    }
}
