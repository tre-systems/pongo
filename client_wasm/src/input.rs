//! Keyboard input handling and stationary-input deduplication.
//!
//! Both keyboard handlers return the new paddle direction (-1 up, 0 stop, 1 down).
//! The WASD/arrow-key mapping is the input contract.

const INPUT_DEDUP_EPSILON: f32 = 1e-4;

/// Tracks the last transmitted paddle Y so stationary frames do not emit
/// redundant `C2S::Input` packets over the WebSocket.
#[derive(Debug, Default)]
pub struct InputDeduplicator {
    last_sent_y: Option<f32>,
}

impl InputDeduplicator {
    pub fn new() -> Self {
        Self { last_sent_y: None }
    }

    pub fn reset(&mut self) {
        self.last_sent_y = None;
    }

    /// Returns `true` when `y` changed from the last transmitted value (or no
    /// value has been sent yet since the last reset) and updates the tracked Y.
    pub fn should_send(&mut self, y: f32) -> bool {
        if let Some(prev) = self.last_sent_y {
            if (prev - y).abs() < INPUT_DEDUP_EPSILON {
                return false;
            }
        }
        self.last_sent_y = Some(y);
        true
    }
}

pub fn handle_key_down(key: &str, current_dir: i8) -> i8 {
    match key {
        "ArrowUp" | "w" | "W" => -1,
        "ArrowDown" | "s" | "S" => 1,
        _ => current_dir,
    }
}

pub fn handle_key_up(key: &str, current_dir: i8) -> i8 {
    match key {
        "ArrowUp" | "w" | "W" | "ArrowDown" | "s" | "S" => 0,
        _ => current_dir,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_keyboard_mapping() {
        assert_eq!(handle_key_down("ArrowUp", 0), -1);
        assert_eq!(handle_key_down("w", 0), -1);
        assert_eq!(handle_key_down("W", 0), -1);
        assert_eq!(handle_key_down("ArrowDown", 0), 1);
        assert_eq!(handle_key_down("s", 0), 1);
        assert_eq!(handle_key_down("S", 0), 1);
        assert_eq!(handle_key_down("x", 1), 1);

        assert_eq!(handle_key_up("ArrowUp", -1), 0);
        assert_eq!(handle_key_up("s", 1), 0);
        assert_eq!(handle_key_up("x", 1), 1);
    }

    #[test]
    fn test_input_deduplicator_skips_stationary_values() {
        let mut dedup = InputDeduplicator::new();

        assert!(dedup.should_send(12.0), "first input always sends");
        assert!(!dedup.should_send(12.0), "stationary Y is deduplicated");
        assert!(
            !dedup.should_send(12.0 + 1e-5),
            "sub-threshold jitter is deduplicated"
        );
        assert!(dedup.should_send(12.25), "meaningful move sends");
        assert!(!dedup.should_send(12.25), "held new position deduplicated");

        dedup.reset();
        assert!(
            dedup.should_send(12.25),
            "reset forces the next poll to send on reconnect/rematch"
        );
    }
}
