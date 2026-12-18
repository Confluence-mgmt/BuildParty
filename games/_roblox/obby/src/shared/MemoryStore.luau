--!strict
-- An in-memory stand-in for a DataStore (T-36): the same GetAsync and
-- UpdateAsync calls Save uses. The server falls back to it in Studio when
-- API access is off, and specs use it as the fake store. Records are copied
-- in and out, like a real DataStore.
local MemoryStore = {}

export type MemoryStore = {
	GetAsync: (self: MemoryStore, key: string) -> any,
	UpdateAsync: (self: MemoryStore, key: string, transform: (old: any) -> any) -> any,
	SetAsync: (self: MemoryStore, key: string, value: any) -> (),
	-- Makes the next `count` calls fail (specs use it to test retries).
	failNext: (self: MemoryStore, count: number) -> (),
	calls: number,
	data: { [string]: any },
}

local function copy(v: any): any
	if type(v) ~= "table" then
		return v
	end
	local out = {}
	for k, x in v do
		out[copy(k)] = copy(x)
	end
	return out
end

function MemoryStore.new(): MemoryStore
	local failures = 0
	local store = { calls = 0, data = {} } :: MemoryStore

	local function enter()
		store.calls += 1
		if failures > 0 then
			failures -= 1
			error("MemoryStore: request failed (failNext)", 0)
		end
	end

	function store.GetAsync(self: MemoryStore, key: string): any
		enter()
		return copy(self.data[key])
	end

	function store.UpdateAsync(self: MemoryStore, key: string, transform: (old: any) -> any): any
		enter()
		local new = transform(copy(self.data[key]))
		if new ~= nil then
			self.data[key] = copy(new)
		end
		return copy(self.data[key])
	end

	function store.SetAsync(self: MemoryStore, key: string, value: any)
		enter()
		self.data[key] = copy(value)
	end

	function store.failNext(_self: MemoryStore, count: number)
		failures = count
	end

	return store
end

return MemoryStore
