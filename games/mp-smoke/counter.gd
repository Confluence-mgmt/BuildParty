extends Node2D
## The shared counter: anyone can bump it, only the server changes it, and the
## value syncs to every client when it changes.

## Synced from the server (on change).
@export var value := 0


func _ready() -> void:
	Net.sync(self, ["value"], true)


func _process(_delta: float) -> void:
	$Label.text = str(value)


## Any player: ask the server to add one.
func request_bump() -> void:
	Net.send_to_server(self, &"bump")


@rpc("any_peer", "call_remote", "reliable")
func bump() -> void:
	if Net.is_server():
		value += 1
