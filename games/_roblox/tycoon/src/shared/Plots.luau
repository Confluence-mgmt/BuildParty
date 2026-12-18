--!strict
-- Who owns which plot (T-36). Pure. A player gets the lowest free plot and
-- keeps it until they leave.
local Plots = {}

export type Plots = { count: number, owners: { [number]: string } }

function Plots.new(count: number): Plots
	return { count = count, owners = {} }
end

function Plots.of(p: Plots, owner: string): number?
	for i, o in p.owners do
		if o == owner then
			return i
		end
	end
	return nil
end

-- The owner's plot, claiming the lowest free one; nil when all are taken.
function Plots.claim(p: Plots, owner: string): number?
	local mine = Plots.of(p, owner)
	if mine then
		return mine
	end
	for i = 1, p.count do
		if p.owners[i] == nil then
			p.owners[i] = owner
			return i
		end
	end
	return nil
end

function Plots.release(p: Plots, owner: string): number?
	local mine = Plots.of(p, owner)
	if mine then
		p.owners[mine] = nil
	end
	return mine
end

return Plots
