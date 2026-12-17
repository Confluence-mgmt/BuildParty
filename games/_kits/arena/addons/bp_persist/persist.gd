extends RefCounted
## Pure helpers for world saves (T-24): wrap a WorldState's get_state() in a
## versioned JSON envelope, read it back, and migrate old state shapes. No
## scene tree and no files, so GUT tests cover all of it. Source of truth:
## games/_shared/persist/. Games get a copy in addons/bp_persist/
## (scripts/game/sync_persist.py); never edit the copy.
##
## The envelope (one JSON object per save):
##   format         "buildparty-world"
##   schema         SCHEMA (the envelope's own shape)
##   state_version  the WorldState's STATE_VERSION when it was saved
##   game_version   build id or git tag of the game that saved it
##   reason         autosave | last-leave | stop | request | manual
##   saved_at       unix seconds
##   state          JSON.from_native(get_state()): exact types survive
##                  (ints stay ints, Vector2 stays Vector2)
##
## A WorldState node (T-19 contract) has get_state() -> Dictionary and
## set_state(state: Dictionary) (returning false means "refused"). Optional: const STATE_VERSION := N (default 1)
## and migrate_state(from_version: int, state: Dictionary) -> Variant, which
## returns the state in the shape of from_version + 1, or null when it can't.

const FORMAT := "buildparty-world"
const SCHEMA := 1
const REASONS := ["autosave", "last-leave", "stop", "request", "manual"]


## The STATE_VERSION a WorldState declares (1 when it declares none).
static func state_version_of(world_state: Object) -> int:
	var v = world_state.get("STATE_VERSION")
	return int(v) if v is int and int(v) >= 1 else 1


## Snapshot a WorldState into an envelope Dictionary.
static func snapshot(world_state: Object, game_version: String, reason: String,
		saved_at: int = int(Time.get_unix_time_from_system())) -> Dictionary:
	var state = world_state.call("get_state")
	if not state is Dictionary:
		push_error("persist: get_state() must return a Dictionary")
		state = {}
	return envelope(state, state_version_of(world_state), game_version, reason, saved_at)


static func envelope(state: Dictionary, state_version: int, game_version: String,
		reason: String, saved_at: int) -> Dictionary:
	return {
		"format": FORMAT,
		"schema": SCHEMA,
		"state_version": state_version,
		"game_version": game_version,
		"reason": reason if reason in REASONS else "manual",
		"saved_at": saved_at,
		"state": JSON.from_native(state),
	}


static func to_json(env: Dictionary) -> String:
	return JSON.stringify(env, "", false)


## Parse save text. Returns {ok, envelope, state, error}; state is the native
## (decoded) Dictionary on success.
static func parse(text: String) -> Dictionary:
	var json := JSON.new()
	if json.parse(text) != OK:
		return _err("not JSON: %s" % json.get_error_message())
	var env = json.data
	if not env is Dictionary:
		return _err("not a JSON object")
	if env.get("format") != FORMAT:
		return _err("not a BuildParty world save")
	if int(env.get("schema", 0)) != SCHEMA:
		return _err("unknown save schema %s" % str(env.get("schema")))
	var sv = env.get("state_version")
	if not (sv is float or sv is int) or int(sv) < 1:
		return _err("bad state_version")
	var state = JSON.to_native(env.get("state"))
	if not state is Dictionary:
		return _err("state is not a Dictionary")
	env.state_version = int(sv)
	env.saved_at = int(env.get("saved_at", 0))
	env.game_version = str(env.get("game_version", ""))
	return {"ok": true, "envelope": env, "state": state, "error": ""}


## Bring a state from `from_version` to `to_version` with `migrator`
## (from_version, state) -> state of from_version + 1, or null. Returns
## {ok, state, error}.
static func migrate(state: Dictionary, from_version: int, to_version: int, migrator: Callable) -> Dictionary:
	if from_version == to_version:
		return {"ok": true, "state": state, "error": ""}
	if from_version > to_version:
		return _err("save is from a newer world (state %d, game knows %d)" % [from_version, to_version])
	if not migrator.is_valid():
		return _err("no migration from state %d to %d" % [from_version, to_version])
	var s: Dictionary = state.duplicate(true)
	for v in range(from_version, to_version):
		var next = migrator.call(v, s)
		if not next is Dictionary:
			return _err("no migration from state %d to %d" % [v, v + 1])
		s = next
	return {"ok": true, "state": s, "error": ""}


## Restore parsed save text into a WorldState (migrating when needed).
## Returns {ok, migrated_from (0 = none), game_version, saved_at, error}.
static func restore(world_state: Object, text: String) -> Dictionary:
	var parsed := parse(text)
	if not parsed.ok:
		return parsed
	var env: Dictionary = parsed.envelope
	var target := state_version_of(world_state)
	var migrator := Callable()
	if world_state.has_method("migrate_state"):
		migrator = Callable(world_state, "migrate_state")
	var m := migrate(parsed.state, env.state_version, target, migrator)
	if not m.ok:
		return m
	# A set_state() that returns false (the T-19 kits do for a state they
	# refuse) failed: report it, so Persist tries the next older save.
	var applied: Variant = world_state.call("set_state", m.state)
	if applied is bool and not applied:
		return _err("the game refused the saved state")
	return {
		"ok": true,
		"migrated_from": env.state_version if env.state_version != target else 0,
		"game_version": env.game_version,
		"saved_at": env.saved_at,
		"error": "",
	}


static func _err(msg: String) -> Dictionary:
	return {"ok": false, "error": msg}
