extends RefCounted
## Hidden verifier: a visible m:ss timer that counts up about 3 s in 3 s.

const CLOCK := "\\b(\\d{1,2}):(\\d{2})\\b"


func _clock(v) -> int:
	var re := RegEx.create_from_string(CLOCK)
	for t in v.texts():
		var m := re.search(t)
		if m != null:
			return m.get_string(1).to_int() * 60 + m.get_string(2).to_int()
	return -1


func run(v) -> void:
	await v.start()
	await v.seconds(1.2)
	var a: int = _clock(v)
	v.expect("a m:ss timer is on screen", a >= 0, "texts: %s" % [v.texts()])
	await v.seconds(3.0)
	var b: int = _clock(v)
	v.expect("it counts up about 3 seconds in 3 seconds", a >= 0 and b - a >= 2 and b - a <= 4, "%d s -> %d s" % [a, b])
