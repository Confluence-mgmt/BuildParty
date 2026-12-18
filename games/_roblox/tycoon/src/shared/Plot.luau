--!strict
-- Builds the plots and shows each plot's state (T-36). Names and BPIds:
--   Plots/Plot3                        tycoon.plot.3
--   Plots/Plot3/Base                   tycoon.plot.3.base
--   Plots/Plot3/Buy_dropper1           tycoon.plot.3.button.dropper1
--   Plots/Plot3/Item_dropper1          tycoon.plot.3.item.dropper1
--   Plots/Plot3/Rebirth                tycoon.plot.3.rebirth
-- Buttons carry ItemId and Cost attributes; a plot carries Plot and Owner.
local Config = require(script.Parent.Config)

local Plot = {}

Plot.FOLDER = "Plots"

local function part(parent: Instance, name: string, id: string, size: Vector3, position: Vector3, color: Color3): Part
	local p = Instance.new("Part")
	p.Name = name
	p.Anchored = true
	p.Size = size
	p.Position = position
	p.Color = color
	p:SetAttribute("BPId", id)
	p.Parent = parent
	return p
end

function Plot.origin(index: number): Vector3
	return Vector3.new((index - 1) * Config.PLOT_SPACING, 0, 0)
end

function Plot.buildAll(parent: Instance): Folder
	local old = parent:FindFirstChild(Plot.FOLDER)
	if old then
		old:Destroy()
	end
	local folder = Instance.new("Folder")
	folder.Name = Plot.FOLDER
	folder:SetAttribute("BPId", "tycoon.plots")
	folder:SetAttribute("BPKit", Config.KIT)
	for i = 1, Config.PLOTS do
		local plot = Instance.new("Model")
		plot.Name = "Plot" .. tostring(i)
		local id = "tycoon.plot." .. tostring(i)
		plot:SetAttribute("BPId", id)
		plot:SetAttribute("Plot", i)
		local o = Plot.origin(i)
		part(plot, "Base", id .. ".base", Config.PLOT_SIZE, o, Color3.fromRGB(90, 150, 90))
		for n, item in Config.ITEMS do
			local button = part(
				plot,
				"Buy_" .. item.id,
				id .. ".button." .. item.id,
				Vector3.new(4, 1, 4),
				o + Vector3.new(-24 + (n - 1) * 8, 1, 24),
				Color3.fromRGB(80, 200, 120)
			)
			button:SetAttribute("ItemId", item.id)
			button:SetAttribute("Cost", item.cost)
			button:SetAttribute("Plot", i)
		end
		local rebirth = part(
			plot,
			"Rebirth",
			id .. ".rebirth",
			Vector3.new(4, 1, 4),
			o + Vector3.new(24, 1, -24),
			Color3.fromRGB(180, 90, 255)
		)
		rebirth:SetAttribute("Plot", i)
		plot.Parent = folder
	end
	folder.Parent = parent
	return folder
end

-- Shows a plot's owner, buyable buttons and owned items. `owned` maps item
-- ids to true; `available` lists the buttons to show. Pass nil for a free plot.
function Plot.show(plot: Instance, owner: string?, owned: { [string]: boolean }?, available: { string }?)
	local index = plot:GetAttribute("Plot")
	local id = "tycoon.plot." .. tostring(index)
	plot:SetAttribute("Owner", owner)
	local show: { [string]: boolean } = {}
	for _, itemId in available or {} do
		show[itemId] = true
	end
	for n, item in Config.ITEMS do
		local button = plot:FindFirstChild("Buy_" .. item.id) :: BasePart?
		if button then
			local visible = owner ~= nil and show[item.id] == true
			button.Transparency = if visible then 0 else 1
			button.CanCollide = visible
			button.CanTouch = visible
		end
		local have = owned ~= nil and owned[item.id] == true
		local existing = plot:FindFirstChild("Item_" .. item.id)
		if have and not existing then
			part(
				plot,
				"Item_" .. item.id,
				id .. ".item." .. item.id,
				Vector3.new(4, 6, 4),
				Plot.origin(index :: number) + Vector3.new(-24 + (n - 1) * 8, 3.5, 0),
				Color3.fromRGB(200, 200, 210)
			)
		elseif existing and not have then
			existing:Destroy()
		end
	end
end

return Plot
