extends Node
## mp-smoke's WorldState (T-19 contract, used by T-24 persistence and T-20 hot
## reload): everything that should survive a restart, as one Dictionary.
## Players are not saved (they come back as new connections); the shared
## counter is.
##
## STATE_VERSION history (the example for migrations):
##   1  {"bumps": int}
##   2  {"counter": int}  (renamed; migrate_state(1, ...) upgrades old saves)

const STATE_VERSION := 2

@onready var counter = $"../Counter"


func _ready() -> void:
	add_to_group(&"bp_world_state")


func get_state() -> Dictionary:
	return {"counter": int(counter.value)}


## Authority only: the value syncs to clients from there.
func set_state(state: Dictionary) -> void:
	counter.value = maxi(int(state.get("counter", 0)), 0)


## from_version -> from_version + 1, or null when the shape is unknown.
func migrate_state(from_version: int, state: Dictionary) -> Variant:
	if from_version == 1 and state.has("bumps"):
		return {"counter": int(state.bumps)}
	return null
