extends "res://scripts/saw_system.gd"
## The template's saw ring, using the kit's networked saw (kit/saw.gd): same
## layout code, but each saw is the kit scene so only the server deals damage.

const KIT_SAW := preload("res://kit/scenes/Saw.tscn")


func add_saw() -> void:
	var saw := KIT_SAW.instantiate()
	saw.name = "Saw%d" % _saws.size()
	saw.z_index = 44
	add_child(saw)
	_saws.append(saw)
	var line := Line2D.new()
	line.name = "Tether%d" % _tethers.size()
	line.width = tether_width
	line.default_color = tether_color
	line.begin_cap_mode = Line2D.LINE_CAP_ROUND
	line.end_cap_mode = Line2D.LINE_CAP_ROUND
	line.z_index = -1
	add_child(line)
	_tethers.append(line)
	_reconfigure()
