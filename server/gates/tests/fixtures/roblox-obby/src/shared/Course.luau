--!strict
-- Pure checkpoint logic for the obby, so specs can test it without a place.
local Course = {}

Course.PLATFORMS = 5
Course.GAP = 8

-- A player may only reach the checkpoint right after their current one.
function Course.nextCheckpoint(current: number, reached: number): number
	if reached == current + 1 and reached <= Course.PLATFORMS then
		return reached
	end
	return current
end

function Course.platformPosition(index: number): Vector3
	return Vector3.new(index * Course.GAP, 4 + index, 0)
end

return Course
