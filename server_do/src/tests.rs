use crate::game_state::{
    Environment, GameClient, GameState, MatchState, COUNTDOWN_ALARM_INTERVAL_MS,
    IDLE_CHECK_ALARM_INTERVAL_MS, IDLE_TIMEOUT_SECS, PLAYING_ALARM_INTERVAL_MS, RECONNECT_GRACE_MS,
};
use game_core::{PlayerId, Simulation};
use proto::S2C;
use std::cell::{Cell, RefCell};
use std::rc::Rc;
use worker::*;

// A throwaway client sink for tests that don't inspect what was sent.
struct MockGameClient;

impl MockGameClient {
    fn new() -> Self {
        Self
    }
}

impl GameClient for MockGameClient {
    fn send_bytes(&self, _bytes: &[u8]) -> Result<()> {
        Ok(())
    }
}

/// Captures raw wire bytes sent to a player so tests can decode and assert
/// exact protocol payloads.
struct RecordingClient {
    msgs: Rc<RefCell<Vec<Vec<u8>>>>,
}

impl RecordingClient {
    fn new() -> (Self, Rc<RefCell<Vec<Vec<u8>>>>) {
        let msgs = Rc::new(RefCell::new(Vec::new()));
        (Self { msgs: msgs.clone() }, msgs)
    }

    fn decode_all(msgs: &Rc<RefCell<Vec<Vec<u8>>>>) -> Vec<S2C> {
        msgs.borrow()
            .iter()
            .map(|b| S2C::from_bytes(b).expect("server must emit valid S2C bytes"))
            .collect()
    }
}

impl GameClient for RecordingClient {
    fn send_bytes(&self, bytes: &[u8]) -> Result<()> {
        self.msgs.borrow_mut().push(bytes.to_vec());
        Ok(())
    }
}

#[derive(Clone)]
struct MockClock(Rc<Cell<u64>>);

impl MockClock {
    fn new(start_ms: u64) -> Self {
        Self(Rc::new(Cell::new(start_ms)))
    }

    fn advance(&self, delta_ms: u64) {
        self.0.set(self.0.get() + delta_ms);
    }
}

struct MockEnv {
    time_ms: Rc<Cell<u64>>,
}

impl MockEnv {
    fn new() -> Self {
        Self {
            time_ms: Rc::new(Cell::new(1000)),
        }
    }

    fn with_clock(clock: &MockClock) -> Self {
        Self {
            time_ms: clock.0.clone(),
        }
    }
}

impl Environment for MockEnv {
    fn now(&self) -> u64 {
        self.time_ms.get()
    }
    fn log(&self, _msg: String) {
        // No-op for tests
    }
}

#[test]
fn test_game_initialization() {
    let gs = GameState::new(Box::new(MockEnv::new()));
    assert_eq!(gs.clients.len(), 0);
    assert_eq!(gs.match_state, MatchState::Waiting);
}

#[test]
fn test_add_player_limit() {
    let mut gs = GameState::new(Box::new(MockEnv::new()));

    // Add player 0
    let res0 = gs.add_player(Box::new(MockGameClient::new()));
    assert!(res0.is_some());
    let (pid0, empty0) = res0.unwrap();
    assert_eq!(pid0, 0);
    assert!(empty0); // Was empty

    // Add player 1
    let res1 = gs.add_player(Box::new(MockGameClient::new()));
    assert!(res1.is_some());
    let (pid1, empty1) = res1.unwrap();
    assert_eq!(pid1, 1);
    assert!(!empty1); // Was not empty

    // Add player 2 (should fail)
    let res2 = gs.add_player(Box::new(MockGameClient::new()));
    assert!(res2.is_none());
}

#[test]
fn test_game_start_condition() {
    let mut gs = GameState::new(Box::new(MockEnv::new()));

    gs.add_player(Box::new(MockGameClient::new()));
    assert_eq!(gs.match_state, MatchState::Waiting);

    gs.add_player(Box::new(MockGameClient::new()));
    // With two players, match should transition to Countdown (not Playing directly)
    assert_eq!(gs.match_state, MatchState::Countdown);
}

#[test]
fn test_player_removal() {
    let mut gs = GameState::new(Box::new(MockEnv::new()));

    gs.add_player(Box::new(MockGameClient::new()));
    gs.remove_player(0);

    assert_eq!(gs.clients.len(), 0);
}

#[test]
fn test_handle_input() {
    let mut gs = GameState::new(Box::new(MockEnv::new()));
    let client0 = Box::new(MockGameClient::new());
    gs.add_player(client0);

    // Send input for player 0
    gs.handle_input(0, 1.0); // Move down

    // Check if input queue has it
    let inputs = gs.sim.net_queue.pop_inputs();
    assert!(!inputs.is_empty());
    assert_eq!(inputs[0].0, PlayerId(0));
    assert_eq!(inputs[0].1, 1.0);
}

#[test]
fn test_disconnect_midmatch_pauses_for_reconnect() {
    let mut gs = GameState::new(Box::new(MockEnv::new()));
    gs.add_player(Box::new(MockGameClient::new()));
    gs.add_player(Box::new(MockGameClient::new()));
    gs.match_state = MatchState::Playing; // pretend the countdown finished

    gs.handle_disconnect(0);

    assert_eq!(gs.match_state, MatchState::Paused);
    assert_eq!(gs.clients.len(), 2, "the slot is held open during grace");
    assert!(!gs.clients.get(&0).unwrap().connected);
    assert!(gs.clients.get(&1).unwrap().connected);
    assert!(gs.reconnect_deadline_ms > 0);
}

#[test]
fn test_reconnect_resumes_match() {
    let mut gs = GameState::new(Box::new(MockEnv::new()));
    gs.add_player(Box::new(MockGameClient::new()));
    gs.add_player(Box::new(MockGameClient::new()));
    gs.match_state = MatchState::Playing;
    gs.handle_disconnect(0);
    assert_eq!(gs.match_state, MatchState::Paused);

    let pid = gs.reconnect_player(Box::new(MockGameClient::new()));
    assert_eq!(pid, Some(0));
    assert_eq!(gs.match_state, MatchState::Countdown);
    assert_eq!(gs.clients.len(), 2);
    assert!(gs.clients.get(&0).unwrap().connected);
    assert_eq!(gs.reconnect_deadline_ms, 0);
}

#[test]
fn test_grace_expiry_forfeits_to_remaining_player() {
    let mut gs = GameState::new(Box::new(MockEnv::new()));
    gs.add_player(Box::new(MockGameClient::new()));
    gs.add_player(Box::new(MockGameClient::new()));
    gs.match_state = MatchState::Playing;
    gs.handle_disconnect(0);
    assert_eq!(gs.match_state, MatchState::Paused);

    // Grace-expiry path (what the alarm does): remove the dropped player.
    gs.remove_player(0);
    assert_eq!(gs.match_state, MatchState::GameOver);
    assert_eq!(gs.clients.len(), 1);
    assert!(gs.clients.contains_key(&1));
}

#[test]
fn test_disconnect_while_waiting_removes_immediately() {
    let mut gs = GameState::new(Box::new(MockEnv::new()));
    gs.add_player(Box::new(MockGameClient::new()));
    // Only one player and still Waiting: a disconnect removes rather than pausing.
    gs.handle_disconnect(0);
    assert_eq!(gs.match_state, MatchState::Waiting);
    assert_eq!(gs.clients.len(), 0);
}

#[test]
fn test_broadcast_state() {
    let mut gs = GameState::new(Box::new(MockEnv::new()));
    let (client, messages) = RecordingClient::new();

    gs.add_player(Box::new(client));
    gs.broadcast_state();

    assert_eq!(messages.borrow().len(), 1);
    let decoded = RecordingClient::decode_all(&messages);
    assert!(matches!(decoded[0], S2C::GameState(_)));
}

#[test]
fn test_player_id_reuses_free_slot_after_removal() {
    let mut gs = GameState::new(Box::new(MockEnv::new()));
    gs.add_player(Box::new(MockGameClient::new())); // id 0
    gs.add_player(Box::new(MockGameClient::new())); // id 1

    // Player 1 leaves; slot 1 is now free while player 0 remains.
    gs.remove_player(1);
    assert_eq!(gs.clients.len(), 1);
    assert!(gs.clients.contains_key(&0));

    // A new join must take the free slot (1), not collide with the existing player 0.
    let (pid, _) = gs
        .add_player(Box::new(MockGameClient::new()))
        .expect("room has space");
    assert_eq!(
        pid, 1,
        "new player takes the free slot, not the occupied id 0"
    );
    assert!(gs.clients.contains_key(&0) && gs.clients.contains_key(&1));
}

#[test]
fn test_restart_match_resets_state() {
    let mut gs = GameState::new(Box::new(MockEnv::new()));
    gs.add_player(Box::new(MockGameClient::new()));
    gs.add_player(Box::new(MockGameClient::new()));

    // Reach GameOver with a stale score and a pending respawn timer.
    gs.sim.score.left = 5;
    gs.sim.respawn_state.start_delay(1.5);
    gs.match_state = MatchState::GameOver;

    gs.restart_match();

    assert_eq!(gs.match_state, MatchState::Countdown);
    assert_eq!(gs.countdown_remaining, 3);
    assert_eq!(gs.sim.score.left, 0);
    assert_eq!(gs.sim.score.right, 0);
    assert_eq!(gs.tick, 0);
    assert!(
        gs.sim.respawn_state.can_respawn(),
        "rematch must clear any pending respawn timer so the ball serves immediately"
    );
    assert_eq!(gs.sim.paddles.len(), 2, "both paddles re-spawn on restart");

    // Restart only fires from GameOver.
    gs.match_state = MatchState::Playing;
    gs.restart_match();
    assert_eq!(
        gs.match_state,
        MatchState::Playing,
        "restart is a no-op outside GameOver"
    );
}

#[test]
fn test_countdown_progression_starts_game() {
    let mut gs = GameState::new(Box::new(MockEnv::new()));
    gs.add_player(Box::new(MockGameClient::new()));
    gs.add_player(Box::new(MockGameClient::new()));
    assert_eq!(gs.match_state, MatchState::Countdown);

    // 3 -> 2 -> 1 -> 0 broadcasts keep the match in Countdown...
    gs.tick_countdown();
    gs.tick_countdown();
    gs.tick_countdown();
    assert_eq!(gs.match_state, MatchState::Countdown);

    // ...then the next tick starts the game.
    gs.tick_countdown();
    assert_eq!(gs.match_state, MatchState::Playing);
}

#[test]
fn test_alarm_grace_expiry_forfeits_via_clock() {
    let clock = MockClock::new(10_000);
    let mut gs = GameState::new(Box::new(MockEnv::with_clock(&clock)));
    let (c0, m0) = RecordingClient::new();
    let (c1, m1) = RecordingClient::new();

    gs.add_player(Box::new(c0));
    gs.add_player(Box::new(c1));
    gs.match_state = MatchState::Playing;
    m0.borrow_mut().clear();
    m1.borrow_mut().clear();

    gs.handle_disconnect(0);
    assert_eq!(gs.match_state, MatchState::Paused);
    assert_eq!(
        RecordingClient::decode_all(&m1),
        vec![S2C::OpponentReconnecting]
    );
    m1.borrow_mut().clear();

    // Just before deadline: match stays Paused and no GameOver is sent.
    clock.advance(RECONNECT_GRACE_MS - 1);
    assert_eq!(gs.process_alarm(), Some(IDLE_CHECK_ALARM_INTERVAL_MS));
    assert_eq!(gs.match_state, MatchState::Paused);
    assert!(m1.borrow().is_empty());

    // Passing the deadline forfeits player 0 and awards the win to player 1.
    clock.advance(1);
    assert_eq!(gs.process_alarm(), Some(IDLE_CHECK_ALARM_INTERVAL_MS));
    assert_eq!(gs.match_state, MatchState::GameOver);
    assert_eq!(gs.clients.len(), 1);
    assert_eq!(
        RecordingClient::decode_all(&m1),
        vec![S2C::GameOver { winner: 1 }]
    );
}

#[test]
fn test_alarm_idle_timeout_reaps_inactive_clients() {
    let clock = MockClock::new(5_000);
    let mut gs = GameState::new(Box::new(MockEnv::with_clock(&clock)));
    let (c0, _m0) = RecordingClient::new();
    let (c1, m1) = RecordingClient::new();

    gs.add_player(Box::new(c0));
    gs.add_player(Box::new(c1));
    gs.match_state = MatchState::Playing;
    m1.borrow_mut().clear();

    // At exactly IDLE_TIMEOUT_SECS elapsed, players are still within the limit.
    clock.advance(IDLE_TIMEOUT_SECS * 1000);
    gs.handle_input(1, 14.0); // player 1 is active; player 0 stays idle
    assert_eq!(gs.process_alarm(), Some(PLAYING_ALARM_INTERVAL_MS));
    assert_eq!(gs.clients.len(), 2);
    assert!(matches!(
        RecordingClient::decode_all(&m1).as_slice(),
        [S2C::GameState(_)]
    ));
    m1.borrow_mut().clear();

    // One second later (> IDLE_TIMEOUT_SECS since player 0's activity), player 0 is reaped.
    clock.advance(2_000);
    assert_eq!(gs.process_alarm(), Some(IDLE_CHECK_ALARM_INTERVAL_MS));
    assert_eq!(gs.clients.len(), 1);
    assert!(gs.clients.contains_key(&1));
    assert_eq!(gs.match_state, MatchState::GameOver);
    assert_eq!(
        RecordingClient::decode_all(&m1),
        vec![S2C::GameOver { winner: 1 }]
    );

    // Once player 1 also goes idle past timeout, the alarm loop stops cleanly.
    clock.advance((IDLE_TIMEOUT_SECS + 1) * 1000);
    assert_eq!(gs.process_alarm(), None);
    assert!(gs.clients.is_empty());
}

#[test]
fn test_alarm_playing_batches_three_fixed_steps_per_50ms_bit_identical() {
    let clock = MockClock::new(1_000);
    let mut gs = GameState::new(Box::new(MockEnv::with_clock(&clock)));
    let (c0, m0) = RecordingClient::new();
    let (c1, m1) = RecordingClient::new();

    gs.add_player(Box::new(c0));
    gs.add_player(Box::new(c1));

    // Drive the full countdown through process_alarm() and verify broadcast bytes.
    assert_eq!(gs.process_alarm(), Some(COUNTDOWN_ALARM_INTERVAL_MS));
    clock.advance(1_000);
    assert_eq!(gs.process_alarm(), Some(COUNTDOWN_ALARM_INTERVAL_MS));
    clock.advance(1_000);
    assert_eq!(gs.process_alarm(), Some(COUNTDOWN_ALARM_INTERVAL_MS));
    clock.advance(1_000);
    assert_eq!(gs.process_alarm(), Some(PLAYING_ALARM_INTERVAL_MS));
    assert_eq!(gs.match_state, MatchState::Playing);

    assert_eq!(
        RecordingClient::decode_all(&m0),
        vec![
            S2C::MatchFound,
            S2C::Countdown { seconds: 3 },
            S2C::Countdown { seconds: 2 },
            S2C::Countdown { seconds: 1 },
            S2C::GameStart,
        ]
    );
    assert_eq!(
        RecordingClient::decode_all(&m0),
        RecordingClient::decode_all(&m1)
    );
    m0.borrow_mut().clear();

    // Advance by one 20 Hz alarm interval (50 ms): runs 3 FIXED_DT steps and emits 1 snapshot.
    clock.advance(PLAYING_ALARM_INTERVAL_MS);
    assert_eq!(gs.process_alarm(), Some(PLAYING_ALARM_INTERVAL_MS));
    assert_eq!(gs.tick, 3);

    let sent = RecordingClient::decode_all(&m0);
    assert_eq!(sent.len(), 1);
    let snap = match &sent[0] {
        S2C::GameState(s) => s.clone(),
        other => panic!("expected GameState, got {other:?}"),
    };

    // Compare against a standalone game_core::Simulation stepped 3 single ticks.
    let mut ref_sim = Simulation::new(12345);
    let initial = ref_sim.config.ball_speed_initial;
    ref_sim.ball.vel = glam::Vec2::new(initial, 0.0);
    let center_y = ref_sim.config.paddle_spawn_y();
    ref_sim.add_paddle(PlayerId(0), center_y);
    ref_sim.add_paddle(PlayerId(1), center_y);
    for _ in 0..3 {
        ref_sim.step();
    }

    assert_eq!(snap.ball_x.to_bits(), ref_sim.ball.pos.x.to_bits());
    assert_eq!(snap.ball_y.to_bits(), ref_sim.ball.pos.y.to_bits());
    assert_eq!(snap.ball_vx.to_bits(), ref_sim.ball.vel.x.to_bits());
    assert_eq!(snap.ball_vy.to_bits(), ref_sim.ball.vel.y.to_bits());
}

#[test]
fn test_lifecycle_reconnect_and_countdown_disconnect_broadcasts() {
    let clock = MockClock::new(1_000);
    let mut gs = GameState::new(Box::new(MockEnv::with_clock(&clock)));
    let (c0, m0) = RecordingClient::new();
    let (c1, m1) = RecordingClient::new();

    gs.add_player(Box::new(c0));
    gs.add_player(Box::new(c1));
    gs.match_state = MatchState::Playing;
    m0.borrow_mut().clear();
    m1.borrow_mut().clear();

    gs.handle_disconnect(0);
    let (c0_rejoin, _m0_rejoin) = RecordingClient::new();
    assert_eq!(gs.reconnect_player(Box::new(c0_rejoin)), Some(0));
    assert_eq!(gs.match_state, MatchState::Countdown);
    assert_eq!(
        RecordingClient::decode_all(&m1),
        vec![S2C::OpponentReconnecting, S2C::OpponentReconnected]
    );
    m1.borrow_mut().clear();

    // If a player disconnects during Waiting/Countdown via remove_player, the other receives OpponentDisconnected.
    gs.remove_player(0);
    assert_eq!(gs.match_state, MatchState::Waiting);
    assert_eq!(
        RecordingClient::decode_all(&m1),
        vec![S2C::OpponentDisconnected]
    );
}
