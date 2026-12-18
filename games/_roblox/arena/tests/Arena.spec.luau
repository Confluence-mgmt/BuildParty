local Config = rbx.require("src/shared/Config.luau")

describe("arena layout", function()
	it("builds the floor, lobby and spawn pads with unique BPIds", function()
		local place = rbx.place()
		local Arena = place.require("src/shared/Arena.luau")
		local folder = Arena.build(place.game.Workspace)
		expect(folder:GetAttribute("BPId")).toBe("arena.root")
		expect(folder:GetAttribute("Phase")).toBe("waiting")
		local seen = {}
		for _, part in folder:GetChildren() do
			local id = part:GetAttribute("BPId")
			expect(type(id)).toBe("string")
			expect(seen[id]).toBeNil()
			seen[id] = true
		end
		expect(#folder:GetChildren()).toBe(2 + #Config.SPAWNS)
		expect(folder:FindFirstChild("Spawn1"):GetAttribute("BPId")).toBe("arena.spawn.1")
		Arena.build(place.game.Workspace)
		local n = 0
		for _, c in place.game.Workspace:GetChildren() do
			if c.Name == "Arena" then
				n += 1
			end
		end
		expect(n).toBe(1)
	end)

	it("spreads players over the spawn pads in turn", function()
		local place = rbx.place()
		local Arena = place.require("src/shared/Arena.luau")
		local n = #Config.SPAWNS
		expect(Arena.spawnFor(1)).toEqual(Config.SPAWNS[1] + Vector3.new(0, 4, 0))
		expect(Arena.spawnFor(n + 1)).toEqual(Arena.spawnFor(1))
	end)

	it("builds the Bonk tool with BPIds unique across the whole arena", function()
		local place = rbx.place()
		local Arena = place.require("src/shared/Arena.luau")
		local Weapon = place.require("src/shared/Weapon.luau")
		local folder = Arena.build(place.game.Workspace)
		local pack = Instance.new("Folder")
		Weapon.build(pack)
		local tool = Weapon.build(pack) -- a second build replaces the first
		expect(#pack:GetChildren()).toBe(1)
		expect(tool:GetAttribute("BPId")).toBe("arena.weapon.bonk")
		expect(tool.Handle:GetAttribute("BPId")).toBe("arena.weapon.bonk.handle")
		local seen = {}
		local all = folder:GetDescendants()
		table.insert(all, folder)
		for _, inst in pack:GetDescendants() do
			table.insert(all, inst)
		end
		for _, inst in all do
			local id = inst:GetAttribute("BPId")
			expect(seen[id]).toBeNil()
			seen[id] = true
		end
	end)
end)
