-- Save through the fake store (MemoryStore). The same spec is in every kit.
local Save = rbx.require("src/shared/Save.luau")
local MemoryStore = rbx.require("src/shared/MemoryStore.luau")

local function defaults()
	return { coins = 0, items = {} }
end

local function opts(extra)
	local o = { version = 2, defaults = defaults, wait = function() end }
	for k, v in extra or {} do
		o[k] = v
	end
	return o
end

describe("Save", function()
	it("gives defaults to a new player and saves round trip", function()
		local store = MemoryStore.new()
		local saver = Save.new(store, opts())
		local ok, data = saver.load(7)
		expect(ok).toBe(true)
		expect(data).toEqual({ coins = 0, items = {} })
		data.coins = 12
		table.insert(data.items, "hat")
		expect(saver.save(7, data)).toBe(true)
		expect(store.data["player_7"]).toEqual({ v = 2, data = { coins = 12, items = { "hat" } } })
		local again = Save.new(store, opts())
		local ok2, data2 = again.load(7)
		expect(ok2).toBe(true)
		expect(data2).toEqual({ coins = 12, items = { "hat" } })
	end)

	it("retries a failed load and succeeds", function()
		local store = MemoryStore.new()
		store.data["player_1"] = { v = 2, data = { coins = 5, items = {} } }
		store:failNext(2)
		local waits = {}
		local saver = Save.new(
			store,
			opts({
				wait = function(s)
					table.insert(waits, s)
				end,
			})
		)
		local ok, data = saver.load(1)
		expect(ok).toBe(true)
		expect(data.coins).toBe(5)
		expect(waits).toEqual({ 1, 2 })
	end)

	it("never overwrites the store after a load that failed every retry", function()
		local store = MemoryStore.new()
		store.data["player_1"] = { v = 2, data = { coins = 99, items = {} } }
		store:failNext(3)
		local saver = Save.new(store, opts())
		local ok, data = saver.load(1)
		expect(ok).toBe(false)
		expect(data.coins).toBe(0)
		expect(saver.isLoaded(1)).toBe(false)
		expect(saver.save(1, { coins = 1, items = {} })).toBe(false)
		expect(store.data["player_1"].data.coins).toBe(99)
	end)

	it("migrates an older record and fills new fields from the defaults", function()
		local store = MemoryStore.new()
		store.data["player_3"] = { v = 1, data = { money = 40 } }
		local saver = Save.new(
			store,
			opts({
				migrate = function(data, from)
					expect(from).toBe(1)
					return { coins = data.money }
				end,
			})
		)
		local ok, data = saver.load(3)
		expect(ok).toBe(true)
		expect(data).toEqual({ coins = 40, items = {} })
		expect(saver.save(3, data)).toBe(true)
		expect(store.data["player_3"].v).toBe(2)
	end)

	it("refuses an older record with no migration, a newer record and a foreign value", function()
		local store = MemoryStore.new()
		store.data["player_1"] = { v = 1, data = { coins = 1 } }
		store.data["player_2"] = { v = 3, data = { coins = 2 } }
		store.data["player_3"] = "not a record"
		local saver = Save.new(store, opts())
		for id = 1, 3 do
			local ok = saver.load(id)
			expect(ok).toBe(false)
			expect(saver.save(id, defaults())).toBe(false)
		end
		expect(store.data["player_2"]).toEqual({ v = 3, data = { coins = 2 } })
		expect(store.data["player_3"]).toBe("not a record")
	end)

	it("does not write over a newer version saved by another server mid-session", function()
		local store = MemoryStore.new()
		local saver = Save.new(store, opts())
		local _, data = saver.load(4)
		store.data["player_4"] = { v = 3, data = { coins = 500 } }
		expect(saver.save(4, data)).toBe(false)
		expect(store.data["player_4"].data.coins).toBe(500)
	end)

	it("retries a failed save, and gives up after the retries", function()
		local store = MemoryStore.new()
		local saver = Save.new(store, opts())
		local _, data = saver.load(5)
		data.coins = 3
		store:failNext(2)
		expect(saver.save(5, data)).toBe(true)
		expect(store.data["player_5"].data.coins).toBe(3)
		store:failNext(3)
		data.coins = 4
		expect(saver.save(5, data)).toBe(false)
		expect(store.data["player_5"].data.coins).toBe(3)
	end)

	it("saves a copy, so later changes do not leak into the store", function()
		local store = MemoryStore.new()
		local saver = Save.new(store, opts())
		local _, data = saver.load(6)
		saver.save(6, data)
		data.coins = 1000
		expect(store.data["player_6"].data.coins).toBe(0)
	end)

	it("stops saving after release", function()
		local saver = Save.new(MemoryStore.new(), opts())
		local _, data = saver.load(8)
		saver.release(8)
		expect(saver.save(8, data)).toBe(false)
	end)
end)
