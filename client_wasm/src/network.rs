//! Network message handling

use crate::state::{GameState, MatchEvent};
use proto::{C2S, S2C};

/// Handle incoming server message
pub fn handle_message(msg: S2C, game_state: &mut GameState) -> Result<(), String> {
    match msg {
        S2C::Welcome { player_id } => {
            game_state.set_player_id(player_id);
        }
        S2C::MatchFound => {
            game_state.reset();
            game_state.match_event = MatchEvent::MatchFound;
        }
        S2C::Countdown { seconds } => {
            // Reset only when transitioning out of a completed match (rematch).
            // During a reconnect resume (winner is None), keep the buffered
            // snapshot so the court and score don't blip to 0:0.
            if game_state.winner.is_some() {
                game_state.reset();
            }
            game_state.match_event = MatchEvent::Countdown(seconds);
        }
        S2C::GameStart => {
            game_state.match_event = MatchEvent::GameStart;
        }
        S2C::GameState(snapshot) => {
            game_state.set_scores(snapshot.score_left, snapshot.score_right);
            game_state.set_current(snapshot);
        }
        S2C::GameOver { winner } => {
            game_state.set_winner(winner);
        }
        S2C::OpponentDisconnected => {
            game_state.match_event = MatchEvent::OpponentDisconnected;
        }
        S2C::OpponentReconnecting => {
            game_state.match_event = MatchEvent::OpponentReconnecting;
        }
        S2C::OpponentReconnected => {
            game_state.match_event = MatchEvent::OpponentReconnected;
        }
        S2C::Pong { t_ms: _ } => {
            // Ping response handled by caller, should not reach here
            return Err("Pong message should be handled separately".to_string());
        }
    }
    Ok(())
}

/// Build a Join message. The match code must be exactly 5 characters.
pub fn create_join_message(code: &str) -> Result<Vec<u8>, String> {
    let code_bytes: Vec<u8> = code.bytes().take(5).collect();
    if code_bytes.len() != 5 {
        return Err("Match code must be exactly 5 characters".to_string());
    }
    let mut code_array = [0u8; 5];
    code_array.copy_from_slice(&code_bytes);
    C2S::Join { code: code_array }
        .to_bytes()
        .map_err(|e| format!("Failed to serialize join message: {:?}", e))
}

pub fn create_input_message(player_id: u8, y: f32, seq: u32) -> Result<Vec<u8>, String> {
    C2S::Input { player_id, y, seq }
        .to_bytes()
        .map_err(|e| format!("Failed to serialize input message: {:?}", e))
}

pub fn create_restart_message() -> Result<Vec<u8>, String> {
    C2S::Restart
        .to_bytes()
        .map_err(|e| format!("Failed to serialize restart message: {:?}", e))
}

pub fn create_ping_message(t_ms: u32) -> Result<Vec<u8>, String> {
    C2S::Ping { t_ms }
        .to_bytes()
        .map_err(|e| format!("Failed to serialize ping message: {:?}", e))
}

#[cfg(test)]
mod tests {
    use super::*;
    use proto::GameStateSnapshot;

    #[test]
    fn test_reconnect_countdown_and_gamestart_preserve_snapshot() {
        let mut gs = GameState::new();
        gs.set_player_id(0);
        gs.set_scores(3, 2);
        gs.set_current(GameStateSnapshot {
            tick: 240,
            ball_x: 21.5,
            ball_y: 8.5,
            ball_vx: 12.0,
            ball_vy: -4.0,
            paddle_left_y: 6.0,
            paddle_right_y: 17.0,
            score_left: 3,
            score_right: 2,
        });
        gs.snap_display_to_current();

        handle_message(S2C::Countdown { seconds: 3 }, &mut gs).unwrap();
        assert_eq!(gs.get_scores(), (3, 2));
        assert_eq!(gs.get_ball_x(), 21.5);
        assert_eq!(gs.get_paddle_left_y(), 6.0);
        assert_eq!(gs.match_event, MatchEvent::Countdown(3));

        handle_message(S2C::GameStart, &mut gs).unwrap();
        assert_eq!(gs.get_scores(), (3, 2));
        assert_eq!(gs.get_ball_x(), 21.5);
        assert_eq!(gs.match_event, MatchEvent::GameStart);
    }

    #[test]
    fn test_rematch_countdown_resets_finished_match() {
        let mut gs = GameState::new();
        gs.set_scores(5, 3);
        gs.set_winner(0);

        handle_message(S2C::Countdown { seconds: 3 }, &mut gs).unwrap();
        assert_eq!(gs.get_scores(), (0, 0));
        assert!(gs.winner.is_none());
        assert_eq!(gs.match_event, MatchEvent::Countdown(3));
    }
}
