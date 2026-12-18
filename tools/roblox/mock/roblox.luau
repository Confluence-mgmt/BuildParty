--!nocheck
-- A small Roblox API mock layer for Lune specs (T-35). Not Roblox: only what
-- the smoke place and the kits use, so game logic in ModuleScripts can be
-- tested outside Roblox Studio. Every mocked name is listed in
-- tools/roblox/README.md ("Mock layer"); add a name there when you add it here.
--
-- Behaviour kept deliberately simple and deterministic:
--   * task.wait / task.delay do not sleep (wait returns 0, delay runs now);
--   * signals fire their handlers synchronously, in connect order;
--   * reading a property that was never set errors like Roblox does
--     ("X is not a valid member of Part"), unless the class has a default.
local M = {}

-- Value types ---------------------------------------------------------------

local Vector3 = {}
Vector3.__index = Vector3
Vector3.__type = "Vector3"

function Vector3.new(x: number?, y: number?, z: number?)
	return setmetatable({ X = x or 0, Y = y or 0, Z = z or 0 }, Vector3)
end
function Vector3.__add(a, b)
	return Vector3.new(a.X + b.X, a.Y + b.Y, a.Z + b.Z)
end
function Vector3.__sub(a, b)
	return Vector3.new(a.X - b.X, a.Y - b.Y, a.Z - b.Z)
end
function Vector3.__mul(a, b)
	if type(a) == "number" then
		a, b = b, a
	end
	if type(b) == "number" then
		return Vector3.new(a.X * b, a.Y * b, a.Z * b)
	end
	return Vector3.new(a.X * b.X, a.Y * b.Y, a.Z * b.Z)
end
function Vector3.__eq(a, b)
	return a.X == b.X and a.Y == b.Y and a.Z == b.Z
end
function Vector3.__tostring(v)
	return string.format("%g, %g, %g", v.X, v.Y, v.Z)
end
Vector3.__index = function(v, k)
	if k == "Magnitude" then
		return math.sqrt(v.X * v.X + v.Y * v.Y + v.Z * v.Z)
	end
	return rawget(Vector3, k)
end
M.Vector3 = { new = Vector3.new, zero = Vector3.new(0, 0, 0), one = Vector3.new(1, 1, 1) }

local Color3 = { __type = "Color3" }
Color3.__index = Color3
Color3.__eq = function(a, b)
	return a.R == b.R and a.G == b.G and a.B == b.B
end
M.Color3 = {
	new = function(r, g, b)
		return setmetatable({ R = r or 0, G = g or 0, B = b or 0 }, Color3)
	end,
	fromRGB = function(r, g, b)
		return setmetatable({ R = (r or 0) / 255, G = (g or 0) / 255, B = (b or 0) / 255 }, Color3)
	end,
}

local UDim2 = { __type = "UDim2" }
UDim2.__index = UDim2
UDim2.__eq = function(a, b)
	return a.XScale == b.XScale and a.XOffset == b.XOffset and a.YScale == b.YScale and a.YOffset == b.YOffset
end
M.UDim2 = {
	new = function(xs, xo, ys, yo)
		return setmetatable({ XScale = xs or 0, XOffset = xo or 0, YScale = ys or 0, YOffset = yo or 0 }, UDim2)
	end,
	fromOffset = function(x, y)
		return setmetatable({ XScale = 0, XOffset = x or 0, YScale = 0, YOffset = y or 0 }, UDim2)
	end,
	fromScale = function(x, y)
		return setmetatable({ XScale = x or 0, XOffset = 0, YScale = y or 0, YOffset = 0 }, UDim2)
	end,
}

-- Enum.X.Y is a value whose tostring is "Enum.X.Y" (any X and Y).
M.Enum = setmetatable({}, {
	__index = function(_, group)
		return setmetatable({}, {
			__index = function(_, item)
				return setmetatable({ Name = item, EnumType = group }, {
					__type = "EnumItem",
					__tostring = function()
						return "Enum." .. group .. "." .. item
					end,
				})
			end,
		})
	end,
})

-- Signals --------------------------------------------------------------------

local function newSignal()
	local handlers = {}
	local signal = {}
	function signal:Connect(fn)
		local entry = { fn = fn, connected = true }
		table.insert(handlers, entry)
		return {
			Connected = true,
			Disconnect = function(conn)
				entry.connected = false
				conn.Connected = false
			end,
		}
	end
	function signal:Once(fn)
		local c
		c = signal:Connect(function(...)
			c:Disconnect()
			fn(...)
		end)
		return c
	end
	-- Test helper (not Roblox): fire every connected handler now.
	function signal:Fire(...)
		for _, h in table.clone(handlers) do
			if h.connected then
				h.fn(...)
			end
		end
	end
	return signal
end
M.newSignal = newSignal

-- Instances ------------------------------------------------------------------

-- Class -> superclass, for IsA. A class not listed is a direct Instance.
local SUPER = {
	Part = "BasePart",
	MeshPart = "BasePart",
	SpawnLocation = "Part",
	BasePart = "PVInstance",
	Model = "PVInstance",
	PVInstance = "Instance",
	Script = "BaseScript",
	LocalScript = "Script",
	BaseScript = "LuaSourceContainer",
	ModuleScript = "LuaSourceContainer",
	ScreenGui = "LayerCollector",
	LayerCollector = "GuiBase2d",
	TextLabel = "GuiObject",
	TextButton = "GuiButton",
	GuiButton = "GuiObject",
	Frame = "GuiObject",
	GuiObject = "GuiBase2d",
	Workspace = "Model",
}

-- Defaults read before anything is set.
local DEFAULTS = {
	BasePart = function()
		return {
			Anchored = false,
			CanCollide = true,
			Transparency = 0,
			Size = Vector3.new(4, 1, 2),
			Position = Vector3.new(0, 0, 0),
			Color = M.Color3.new(0.64, 0.64, 0.64),
		}
	end,
	GuiObject = function()
		return { Visible = true, Size = M.UDim2.new(), Position = M.UDim2.new() }
	end,
	TextLabel = function()
		return { Text = "Label" }
	end,
	TextButton = function()
		return { Text = "Button" }
	end,
	ScreenGui = function()
		return { Enabled = true, ResetOnSpawn = true }
	end,
}

local function isA(className: string, wanted: string): boolean
	local c = className
	while c do
		if c == wanted then
			return true
		end
		c = SUPER[c] or (c ~= "Instance" and "Instance" or nil)
	end
	return false
end

local Instance = {}
local methods = {}

local function props(className)
	local p = {}
	local c = className
	local chain = {}
	while c do
		table.insert(chain, 1, c)
		c = SUPER[c] or (c ~= "Instance" and "Instance" or nil)
	end
	for _, cls in chain do
		local d = DEFAULTS[cls]
		if d then
			for k, v in d() do
				p[k] = v
			end
		end
	end
	return p
end

local function newInstance(className: string, parent)
	local state = {
		ClassName = className,
		Name = className,
		Parent = nil,
		children = {},
		attributes = {},
		attrSignals = {},
		props = props(className),
		ChildAdded = newSignal(),
		AttributeChanged = newSignal(),
		Destroying = newSignal(),
	}
	local inst = setmetatable({}, Instance)
	rawset(Instance.states, inst, state)
	if parent then
		inst.Parent = parent
	end
	return inst
end

Instance.states = setmetatable({}, { __mode = "k" })
Instance.__type = "Instance"

Instance.__index = function(inst, key)
	local s = Instance.states[inst]
	if key == "ClassName" or key == "Name" or key == "Parent" then
		return s[key]
	end
	if key == "ChildAdded" or key == "AttributeChanged" or key == "Destroying" then
		return s[key]
	end
	if methods[key] then
		return methods[key]
	end
	if s.props[key] ~= nil then
		return s.props[key]
	end
	for _, child in s.children do
		if Instance.states[child].Name == key then
			return child
		end
	end
	local extra = s.extra and s.extra[key]
	if extra ~= nil then
		return extra
	end
	error(string.format("%s is not a valid member of %s %q", tostring(key), s.ClassName, s.Name), 2)
end

Instance.__newindex = function(inst, key, value)
	local s = Instance.states[inst]
	if key == "Parent" then
		if s.Parent then
			local siblings = Instance.states[s.Parent].children
			local i = table.find(siblings, inst)
			if i then
				table.remove(siblings, i)
			end
		end
		s.Parent = value
		if value then
			table.insert(Instance.states[value].children, inst)
			Instance.states[value].ChildAdded:Fire(inst)
		end
	elseif key == "Name" then
		s.Name = tostring(value)
	elseif key == "ClassName" then
		error("ClassName is read only", 2)
	else
		s.props[key] = value
	end
end

Instance.__tostring = function(inst)
	return Instance.states[inst].Name
end

function methods.IsA(self, className: string): boolean
	return isA(Instance.states[self].ClassName, className)
end
function methods.GetChildren(self)
	return table.clone(Instance.states[self].children)
end
function methods.GetDescendants(self)
	local out = {}
	local function walk(i)
		for _, c in Instance.states[i].children do
			table.insert(out, c)
			walk(c)
		end
	end
	walk(self)
	return out
end
function methods.FindFirstChild(self, name: string, recursive: boolean?)
	for _, c in Instance.states[self].children do
		if Instance.states[c].Name == name then
			return c
		end
	end
	if recursive then
		for _, c in Instance.states[self].children do
			local hit = methods.FindFirstChild(c, name, true)
			if hit then
				return hit
			end
		end
	end
	return nil
end
function methods.FindFirstChildOfClass(self, className: string)
	for _, c in Instance.states[self].children do
		if Instance.states[c].ClassName == className then
			return c
		end
	end
	return nil
end
function methods.FindFirstChildWhichIsA(self, className: string)
	for _, c in Instance.states[self].children do
		if isA(Instance.states[c].ClassName, className) then
			return c
		end
	end
	return nil
end
-- No yielding in the mock: the child must already exist.
function methods.WaitForChild(self, name: string)
	local c = methods.FindFirstChild(self, name)
	if not c then
		error(
			string.format(
				"WaitForChild(%q) on %s: no such child (the mock never yields)",
				name,
				Instance.states[self].Name
			),
			2
		)
	end
	return c
end
function methods.SetAttribute(self, name: string, value)
	local s = Instance.states[self]
	s.attributes[name] = value
	s.AttributeChanged:Fire(name)
	if s.attrSignals[name] then
		s.attrSignals[name]:Fire()
	end
end
function methods.GetAttribute(self, name: string)
	return Instance.states[self].attributes[name]
end
function methods.GetAttributes(self)
	return table.clone(Instance.states[self].attributes)
end
function methods.GetAttributeChangedSignal(self, name: string)
	local s = Instance.states[self]
	s.attrSignals[name] = s.attrSignals[name] or newSignal()
	return s.attrSignals[name]
end
function methods.Destroy(self)
	local s = Instance.states[self]
	s.Destroying:Fire()
	for _, c in table.clone(s.children) do
		methods.Destroy(c)
	end
	self.Parent = nil
end
function methods.ClearAllChildren(self)
	for _, c in table.clone(Instance.states[self].children) do
		methods.Destroy(c)
	end
end
function methods.GetFullName(self)
	local s = Instance.states[self]
	if s.Parent and Instance.states[s.Parent].ClassName ~= "DataModel" then
		return methods.GetFullName(s.Parent) .. "." .. s.Name
	end
	return s.Name
end

M.Instance = {
	new = function(className: string, parent)
		assert(type(className) == "string", "Instance.new needs a class name")
		if className == "DataModel" then
			error("Instance.new: cannot create a DataModel", 2)
		end
		return newInstance(className, parent)
	end,
}

-- Test helper (not Roblox): extra read-only members of an instance (service methods, LocalPlayer).
function M.extend(inst, extra)
	Instance.states[inst].extra = extra
	return inst
end

function M.isInstance(v): boolean
	return type(v) == "table" and Instance.states[v] ~= nil
end

-- The DataModel ----------------------------------------------------------------

-- Services the smoke place and kits use. game:GetService of any other name errors.
M.SERVICES = {
	"Workspace",
	"ReplicatedStorage",
	"ServerScriptService",
	"ServerStorage",
	"StarterPlayer",
	"StarterGui",
	"Players",
	"RunService",
	"Lighting",
}

function M.newGame(opts: { client: boolean? }?)
	local client = opts and opts.client or false
	local game = newInstance("DataModel")
	Instance.states[game].Name = "Game"
	local services = {}
	for _, name in M.SERVICES do
		local svc = newInstance(name)
		Instance.states[svc].Name = name
		svc.Parent = game
		services[name] = svc
	end
	-- Players: one local player with a PlayerGui, so client scripts run.
	local player = newInstance("Player")
	Instance.states[player].Name = "Player1"
	player.Parent = services.Players
	local gui = newInstance("PlayerGui")
	Instance.states[gui].Name = "PlayerGui"
	gui.Parent = player
	M.extend(services.Players, {
		LocalPlayer = player,
		PlayerAdded = newSignal(),
		PlayerRemoving = newSignal(),
		GetPlayers = function()
			return { player }
		end,
	})
	M.extend(services.RunService, {
		Heartbeat = newSignal(),
		Stepped = newSignal(),
		IsServer = function()
			return not client
		end,
		IsClient = function()
			return client
		end,
		IsStudio = function()
			return false
		end,
	})
	M.extend(game, {
		GetService = function(_, name: string)
			local svc = services[name]
			if not svc then
				error(string.format("GetService(%q): not in the mock layer (tools/roblox/mock/roblox.luau)", name), 2)
			end
			return svc
		end,
		Workspace = services.Workspace,
	})
	return game, services, player
end

-- task: deterministic, never sleeps.
M.task = {
	wait = function(_: number?)
		return 0
	end,
	spawn = function(fn, ...)
		local co = coroutine.create(fn)
		local ok, err = coroutine.resume(co, ...)
		if not ok then
			error(err, 0)
		end
		return co
	end,
	defer = function(fn, ...)
		return M.task.spawn(fn, ...)
	end,
	delay = function(_: number, fn, ...)
		return M.task.spawn(fn, ...)
	end,
}

-- typeof: Roblox type names for mocked values.
function M.typeof(v): string
	if M.isInstance(v) then
		return "Instance"
	end
	local mt = getmetatable(v)
	if type(mt) == "table" and rawget(mt, "__type") then
		return rawget(mt, "__type")
	end
	return typeof(v)
end

return M
