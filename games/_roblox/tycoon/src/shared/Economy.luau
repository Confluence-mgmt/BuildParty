--!strict
-- The tycoon's money rules (T-36). Pure: income per tick, buying in order,
-- rebirths. `items` is a list of Config.Item.
local Economy = {}

export type Item = { id: string, name: string, cost: number, income: number, requires: string? }
export type State = { cash: number, owned: { [string]: boolean }, rebirths: number }
export type Rules = { baseIncome: number, rebirthCost: number, rebirthBonus: number }
export type BuyResult = "ok" | "unknown" | "owned" | "locked" | "cash"

function Economy.new(): State
	return { cash = 0, owned = {}, rebirths = 0 }
end

function Economy.find(items: { Item }, id: string): Item?
	for _, item in items do
		if item.id == id then
			return item
		end
	end
	return nil
end

function Economy.multiplier(s: State, rules: Rules): number
	return 1 + rules.rebirthBonus * s.rebirths
end

function Economy.incomePerTick(s: State, items: { Item }, rules: Rules): number
	local base = rules.baseIncome
	for _, item in items do
		if s.owned[item.id] then
			base += item.income
		end
	end
	return math.floor(base * Economy.multiplier(s, rules) + 0.5)
end

function Economy.tick(s: State, items: { Item }, rules: Rules, ticks: number?): number
	local earned = Economy.incomePerTick(s, items, rules) * math.max(0, math.floor(ticks or 1))
	s.cash += earned
	return earned
end

function Economy.canBuy(s: State, items: { Item }, id: string): BuyResult
	local item = Economy.find(items, id)
	if not item then
		return "unknown"
	end
	if s.owned[id] then
		return "owned"
	end
	if item.requires and not s.owned[item.requires] then
		return "locked"
	end
	if s.cash < item.cost then
		return "cash"
	end
	return "ok"
end

function Economy.buy(s: State, items: { Item }, id: string): BuyResult
	local result = Economy.canBuy(s, items, id)
	if result == "ok" then
		local item = Economy.find(items, id) :: Item
		s.cash -= item.cost
		s.owned[id] = true
	end
	return result
end

-- Items whose buttons show: not owned, and their requirement is owned.
function Economy.available(s: State, items: { Item }): { string }
	local out = {}
	for _, item in items do
		if not s.owned[item.id] and (item.requires == nil or s.owned[item.requires]) then
			table.insert(out, item.id)
		end
	end
	return out
end

function Economy.rebirthCost(s: State, rules: Rules): number
	return rules.rebirthCost * 2 ^ s.rebirths
end

function Economy.rebirth(s: State, rules: Rules): boolean
	local cost = Economy.rebirthCost(s, rules)
	if s.cash < cost then
		return false
	end
	s.cash = 0
	s.owned = {}
	s.rebirths += 1
	return true
end

return Economy
