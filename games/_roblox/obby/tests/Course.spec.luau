local Config = rbx.require("src/shared/Config.luau")

describe("obby course", function()
	it("builds every checkpoint and hazard with a stable name and a unique BPId", function()
		local place = rbx.place()
		local Course = place.require("src/shared/Course.luau")
		local folder = Course.build(place.game.Workspace)
		expect(folder.Name).toBe("Course")
		expect(folder:GetAttribute("BPKit")).toBe("obby")
		local seen = {}
		for _, part in folder:GetChildren() do
			local id = part:GetAttribute("BPId")
			expect(type(id)).toBe("string")
			expect(seen[id]).toBeNil()
			seen[id] = true
		end
		local n = #Config.STAGES
		expect(#folder:GetChildren()).toBe(n + #Config.HAZARDS)
		expect(folder:FindFirstChild("Checkpoint1"):GetAttribute("BPId")).toBe("obby.checkpoint.1")
		expect(folder:FindFirstChild("Checkpoint" .. n):GetAttribute("BPId")).toBe("obby.finish")
		expect(folder:FindFirstChild("Checkpoint2"):GetAttribute("Stage")).toBe(2)
		expect(folder:FindFirstChild("Hazard1"):GetAttribute("Hazard")).toBe(true)
		expect(folder:FindFirstChild("Checkpoint2").Anchored).toBe(true)
	end)

	it("replaces an old course instead of adding a second one", function()
		local place = rbx.place()
		local Course = place.require("src/shared/Course.luau")
		Course.build(place.game.Workspace)
		Course.build(place.game.Workspace)
		local count = 0
		for _, c in place.game.Workspace:GetChildren() do
			if c.Name == "Course" then
				count += 1
			end
		end
		expect(count).toBe(1)
	end)

	it("respawns above the checkpoint, clamped to the course", function()
		local place = rbx.place()
		local Course = place.require("src/shared/Course.luau")
		expect(Course.spawnPosition(2)).toEqual(Config.STAGES[2].position + Vector3.new(0, Config.SPAWN_HEIGHT, 0))
		expect(Course.spawnPosition(0)).toEqual(Course.spawnPosition(1))
		expect(Course.spawnPosition(99)).toEqual(Course.spawnPosition(#Config.STAGES))
	end)

	it("keeps every jump inside the reach of default Roblox movement", function()
		local place = rbx.place()
		local Course = place.require("src/shared/Course.luau")
		expect(Config.MAX_GAP <= 6).toBe(true)
		expect(Config.MAX_RISE <= 2).toBe(true)
		for i = 2, #Config.STAGES do
			local gap, rise = Course.jump(Config.STAGES[i - 1], Config.STAGES[i])
			expect(gap > 0).toBe(true) -- a real jump, not touching pads
			expect(gap <= Config.MAX_GAP).toBe(true)
			expect(rise <= Config.MAX_RISE).toBe(true)
		end
		local gap, rise = Course.jump(Config.STAGES[1], Config.STAGES[2])
		expect(gap).toBe(5)
		expect(rise).toBe(1)
	end)
end)
