//! Canvas2D renderer: draws the court, ball, trail, and paddles from the game state.

use crate::state::GameState;
use wasm_bindgen::JsCast;
use web_sys::{CanvasRenderingContext2d, HtmlCanvasElement};

// Arena + entity sizes (units) come from game_core so the renderer never drifts
// from the authoritative simulation. Paddle X is the fixed inset Config uses.
const ARENA_W: f32 = game_core::Params::ARENA_WIDTH;
const ARENA_H: f32 = game_core::Params::ARENA_HEIGHT;
const PADDLE_W: f32 = game_core::Params::PADDLE_WIDTH;
const PADDLE_H: f32 = game_core::Params::PADDLE_HEIGHT;
const BALL_R: f32 = game_core::Params::BALL_RADIUS;
const PADDLE_LEFT_X: f32 = 1.5;
const PADDLE_RIGHT_X: f32 = ARENA_W - 1.5;
const TRAIL_LEN: usize = 6;

pub struct Renderer {
    canvas: HtmlCanvasElement,
    ctx: CanvasRenderingContext2d,
    width: f64,
    height: f64,
    dpr: f64,
    trail: Vec<(f32, f32)>,
}

impl Renderer {
    pub fn new(canvas: HtmlCanvasElement) -> Result<Self, String> {
        let width = canvas.width() as f64;
        let height = canvas.height() as f64;
        let ctx = canvas
            .get_context("2d")
            .map_err(|_| "failed to get 2d context".to_string())?
            .ok_or_else(|| "2d context not available".to_string())?
            .dyn_into::<CanvasRenderingContext2d>()
            .map_err(|_| "object is not a CanvasRenderingContext2d".to_string())?;
        Ok(Self {
            canvas,
            ctx,
            width,
            height,
            dpr: 1.0,
            trail: Vec::with_capacity(TRAIL_LEN),
        })
    }

    /// Resize the canvas backing store to match CSS pixels * `dpr` for sharp HiDPI rendering.
    pub fn resize(&mut self, css_width: f64, css_height: f64, dpr: f64) {
        if css_width < 1.0 || css_height < 1.0 {
            return;
        }
        let clamped_dpr = dpr.clamp(1.0, 3.0);
        let target_w = (css_width * clamped_dpr).round().max(1.0) as u32;
        let target_h = (css_height * clamped_dpr).round().max(1.0) as u32;
        if self.canvas.width() == target_w
            && self.canvas.height() == target_h
            && (self.dpr - clamped_dpr).abs() < 1e-3
        {
            return;
        }
        self.canvas.set_width(target_w);
        self.canvas.set_height(target_h);
        self.width = target_w as f64;
        self.height = target_h as f64;
        self.dpr = clamped_dpr;
    }

    pub fn clear_trail(&mut self) {
        self.trail.clear();
    }

    pub fn draw(
        &mut self,
        game_state: &GameState,
        local_paddle_y: f32,
        is_local_game: bool,
    ) -> Result<(), String> {
        let sx = self.width / ARENA_W as f64;
        let sy = self.height / ARENA_H as f64;

        // Court background (matches TRE paper/obsidian aesthetic).
        self.ctx.set_shadow_blur(0.0);
        self.ctx.set_fill_style_str("#070a0d");
        self.ctx.fill_rect(0.0, 0.0, self.width, self.height);

        self.draw_court_markings(sx, sy)?;

        // Paddles: in multiplayer our own paddle uses the locally-integrated Y for a
        // zero-latency feel; everything else comes from the interpolated server state.
        let my_player_id = game_state.get_player_id();
        let left_is_mine = is_local_game || my_player_id == Some(0);
        let right_is_mine = !is_local_game && my_player_id == Some(1);

        let left_y = if !is_local_game && my_player_id == Some(0) {
            local_paddle_y
        } else {
            game_state.get_paddle_left_y()
        };
        let right_y = if !is_local_game && my_player_id == Some(1) {
            local_paddle_y
        } else {
            game_state.get_paddle_right_y()
        };

        self.fill_paddle(PADDLE_LEFT_X, left_y, sx, sy, left_is_mine);
        self.fill_paddle(PADDLE_RIGHT_X, right_y, sx, sy, right_is_mine);

        // Ball + subtle fading trail.
        let ball_x = game_state.get_ball_x();
        let ball_y = game_state.get_ball_y();
        self.update_trail(ball_x, ball_y);
        self.draw_ball_trail(sx, sy)?;

        self.ctx.set_shadow_color("rgba(246, 248, 250, 0.45)");
        self.ctx.set_shadow_blur(10.0 * self.dpr);
        self.ctx.set_fill_style_str("#f6f8fa");
        self.ctx.begin_path();
        self.ctx
            .arc(
                ball_x as f64 * sx,
                ball_y as f64 * sy,
                BALL_R as f64 * sx,
                0.0,
                std::f64::consts::PI * 2.0,
            )
            .map_err(|_| "arc failed".to_string())?;
        self.ctx.fill();
        self.ctx.set_shadow_blur(0.0);

        Ok(())
    }

    fn draw_court_markings(&self, sx: f64, sy: f64) -> Result<(), String> {
        let rail_h = (2.0 * self.dpr).round();
        // Top and bottom court rail accents.
        self.ctx.set_fill_style_str("#1a222a");
        self.ctx.fill_rect(0.0, 0.0, self.width, rail_h);
        self.ctx
            .fill_rect(0.0, self.height - rail_h, self.width, rail_h);

        // Center face-off circle.
        self.ctx.set_stroke_style_str("#1a222a");
        self.ctx.set_line_width(1.5 * self.dpr);
        self.ctx.begin_path();
        self.ctx
            .arc(
                self.width / 2.0,
                self.height / 2.0,
                3.0 * sx,
                0.0,
                std::f64::consts::PI * 2.0,
            )
            .map_err(|_| "center arc failed".to_string())?;
        self.ctx.stroke();

        // Dashed center net.
        self.ctx.set_fill_style_str("#25303b");
        let dash_w = (2.0 * self.dpr).round();
        let dash_h = 0.6 * sy;
        let step = 1.35 * sy;
        let mut y = 0.55 * sy;
        while y + dash_h <= self.height - 0.3 * sy {
            self.ctx
                .fill_rect(self.width / 2.0 - dash_w / 2.0, y, dash_w, dash_h);
            y += step;
        }

        Ok(())
    }

    fn update_trail(&mut self, ball_x: f32, ball_y: f32) {
        if let Some(&(prev_x, prev_y)) = self.trail.last() {
            let dist_sq = (ball_x - prev_x).powi(2) + (ball_y - prev_y).powi(2);
            if dist_sq > 16.0 {
                // Ball respawned/teleported across the court: reset the trail.
                self.trail.clear();
            } else if dist_sq < 0.002 {
                // Ball is stationary (e.g. during respawn or pause): fade out.
                if !self.trail.is_empty() {
                    self.trail.remove(0);
                }
                return;
            }
        }
        if self.trail.len() >= TRAIL_LEN {
            self.trail.remove(0);
        }
        self.trail.push((ball_x, ball_y));
    }

    fn draw_ball_trail(&self, sx: f64, sy: f64) -> Result<(), String> {
        let len = self.trail.len();
        if len <= 1 {
            return Ok(());
        }
        self.ctx.set_shadow_blur(0.0);
        for (i, &(x, y)) in self.trail[..len - 1].iter().enumerate() {
            let t = (i + 1) as f64 / len as f64;
            let alpha = 0.05 + 0.16 * t;
            let radius = (BALL_R as f64 * sx) * (0.45 + 0.45 * t);
            self.ctx
                .set_fill_style_str(&format!("rgba(118, 239, 172, {alpha:.3})"));
            self.ctx.begin_path();
            self.ctx
                .arc(
                    x as f64 * sx,
                    y as f64 * sy,
                    radius,
                    0.0,
                    std::f64::consts::PI * 2.0,
                )
                .map_err(|_| "trail arc failed".to_string())?;
            self.ctx.fill();
        }
        Ok(())
    }

    fn fill_paddle(&self, center_x: f32, center_y: f32, sx: f64, sy: f64, is_mine: bool) {
        let w = PADDLE_W as f64 * sx;
        let h = PADDLE_H as f64 * sy;
        let x = center_x as f64 * sx - w / 2.0;
        let y = center_y as f64 * sy - h / 2.0;

        if is_mine {
            self.ctx.set_shadow_color("rgba(57, 255, 20, 0.35)");
            self.ctx.set_shadow_blur(12.0 * self.dpr);
            self.ctx.set_fill_style_str("#4ade80");
        } else {
            self.ctx.set_shadow_color("rgba(118, 239, 172, 0.22)");
            self.ctx.set_shadow_blur(8.0 * self.dpr);
            self.ctx.set_fill_style_str("#76efac");
        }
        self.ctx.fill_rect(x, y, w, h);

        // Crisp specular core strip on the inner edge facing the court.
        self.ctx.set_shadow_blur(0.0);
        self.ctx
            .set_fill_style_str(if is_mine { "#d9f99d" } else { "#bbf7d0" });
        let strip_w = (2.0 * self.dpr).round();
        let strip_pad = (2.0 * self.dpr).round();
        let strip_x = if center_x < ARENA_W / 2.0 {
            x + w - strip_w
        } else {
            x
        };
        self.ctx.fill_rect(
            strip_x,
            y + strip_pad,
            strip_w,
            (h - strip_pad * 2.0).max(1.0),
        );
    }
}
