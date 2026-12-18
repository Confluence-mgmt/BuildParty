local Course = rbx.require("src/shared/Course.luau")

describe("Course", function()
	it("moves to the next checkpoint only", function()
		expect(Course.nextCheckpoint(0, 1)).toBe(1)
		expect(Course.nextCheckpoint(1, 3)).toBe(1)
		expect(Course.nextCheckpoint(Course.PLATFORMS, Course.PLATFORMS + 1)).toBe(Course.PLATFORMS)
	end)

	it("spaces the platforms by the gap", function()
		expect(Course.platformPosition(2)).toEqual(Vector3.new(16, 6, 0))
	end)
end)
