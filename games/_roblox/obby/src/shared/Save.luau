--!strict
-- Player saves behind one small interface (T-36). The server passes a real
-- DataStore (DataStoreService:GetDataStore(name)); specs and Studio without
-- API access pass MemoryStore. Saved records are { v = version, data = ... }.
--
-- Rules (the same in every BuildParty Roblox kit):
-- * load retries, then gives up: the player plays on defaults, and their
--   save is REFUSED for the session, so a failed load never overwrites what
--   is in the store;
-- * a record from a newer version is never overwritten either;
-- * an older record is migrated with opts.migrate, then missing fields come
--   from opts.defaults();
-- * save uses UpdateAsync (and cancels the write when a newer version is
--   already there), with the same retries.
local Save = {}

export type Data = { [string]: any }

-- The two DataStore methods the kits use. A GlobalDataStore satisfies it.
export type Store = {
	GetAsync: (self: any, key: string) -> any,
	UpdateAsync: (self: any, key: string, transform: (old: any) -> any) -> any,
}

export type Options = {
	version: number,
	defaults: () -> Data,
	-- Turns a record's data from version `from` into the current version.
	migrate: ((data: Data, from: number) -> Data)?,
	-- Extra attempts after the first (default 2).
	retries: number?,
	-- Called between attempts with the back-off in seconds (default task.wait).
	wait: ((seconds: number) -> ())?,
	-- Key prefix (default "player_").
	prefix: string?,
}

export type Saver = {
	load: (userId: number) -> (boolean, Data),
	save: (userId: number, data: Data) -> boolean,
	release: (userId: number) -> (),
	isLoaded: (userId: number) -> boolean,
	key: (userId: number) -> string,
}

local function deepCopy(v: any): any
	if type(v) ~= "table" then
		return v
	end
	local out = {}
	for k, x in v do
		out[deepCopy(k)] = deepCopy(x)
	end
	return out
end
Save.deepCopy = deepCopy

function Save.new(store: Store, opts: Options): Saver
	local retries = opts.retries or 2
	local pause = opts.wait or function(seconds: number)
		task.wait(seconds)
	end
	local prefix = opts.prefix or "player_"
	-- userId -> true when this session may write that player's record.
	local loaded: { [number]: boolean } = {}

	local function attempt(fn: () -> any): (boolean, any)
		local ok, result = false, nil
		for i = 0, retries do
			if i > 0 then
				pause(i)
			end
			ok, result = pcall(fn)
			if ok then
				return true, result
			end
		end
		return false, result
	end

	local function fill(data: Data): Data
		for k, v in opts.defaults() do
			if data[k] == nil then
				data[k] = v
			end
		end
		return data
	end

	local saver = {} :: Saver

	function saver.key(userId: number): string
		return prefix .. tostring(userId)
	end

	function saver.load(userId: number): (boolean, Data)
		loaded[userId] = nil
		local ok, record = attempt(function()
			return store:GetAsync(saver.key(userId))
		end)
		if not ok then
			return false, opts.defaults()
		end
		if record == nil then
			loaded[userId] = true
			return true, opts.defaults()
		end
		if type(record) ~= "table" or type(record.v) ~= "number" or type(record.data) ~= "table" then
			-- Not ours: keep it, play on defaults, never write over it.
			return false, opts.defaults()
		end
		if record.v > opts.version then
			return false, opts.defaults()
		end
		local data = deepCopy(record.data) :: Data
		if record.v < opts.version then
			if not opts.migrate then
				return false, opts.defaults()
			end
			local mok, migrated = pcall(opts.migrate, data, record.v)
			if not mok or type(migrated) ~= "table" then
				return false, opts.defaults()
			end
			data = migrated
		end
		loaded[userId] = true
		return true, fill(data)
	end

	function saver.save(userId: number, data: Data): boolean
		if loaded[userId] ~= true then
			return false
		end
		local record = { v = opts.version, data = deepCopy(data) }
		local written = true
		local ok = attempt(function()
			written = true
			store:UpdateAsync(saver.key(userId), function(old: any): any
				if type(old) == "table" and type(old.v) == "number" and old.v > opts.version then
					written = false
					return nil -- cancels the write
				end
				return record
			end)
			return nil
		end)
		return ok and written
	end

	function saver.release(userId: number)
		loaded[userId] = nil
	end

	function saver.isLoaded(userId: number): boolean
		return loaded[userId] == true
	end

	return saver
end

return Save
