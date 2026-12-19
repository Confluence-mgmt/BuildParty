// T-37 fixture changes for the Roblox gate tests: the task "add a double-jump
// pad to the obby" (tests/fixtures/roblox-obby), done well once and broken in
// each way the gates must catch. `gate` is where each must be caught.
import { cpSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { GateName } from "../src/types.ts";

export const OBBY = resolve(fileURLToPath(new URL("./fixtures/roblox-obby", import.meta.url)));
export const TASK = "add a double-jump pad to the obby";
export const ACCEPTANCE = [
  "A double-jump pad stands on the course",
  "A player who touched the pad gets exactly one extra jump in the air",
  "The server decides the extra jump; the client cannot grant itself jumps or jump power",
];

/** A scratch copy of the obby fixture: { root, game, out, work }. Not under the repo, so tests never dirty it. */
export function obbyGame(prefix = "bp-roblox-gates-"): { root: string; game: string; out: string; work: string } {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const game = join(root, "games/obby");
  cpSync(OBBY, game, { recursive: true });
  return { root, game, out: join(root, "out"), work: join(root, "work") };
}

const MODULE = `--!strict
-- Double-jump pad rules: a player who touched the pad gets one extra jump in the air.
local DoubleJump = {}

DoubleJump.MAX_JUMPS = 2
DoubleJump.PAD_NAME = "DoubleJumpPad"
DoubleJump.MAX_PAD_DISTANCE = 40

function DoubleJump.canJump(jumpsUsed: number, touchedPad: boolean): boolean
	local limit = if touchedPad then DoubleJump.MAX_JUMPS else 1
	return jumpsUsed < limit
end

function DoubleJump.nearPad(playerPosition: Vector3, padPosition: Vector3): boolean
	return (playerPosition - padPosition).Magnitude <= DoubleJump.MAX_PAD_DISTANCE
end

return DoubleJump
`;

const SPEC = `local DoubleJump = rbx.require("src/shared/DoubleJump.luau")

describe("DoubleJump", function()
	it("allows exactly one extra jump after the pad", function()
		expect(DoubleJump.canJump(1, true)).toBe(true)
		expect(DoubleJump.canJump(2, true)).toBe(false)
	end)

	it("allows no extra jump without the pad", function()
		expect(DoubleJump.canJump(1, false)).toBe(false)
	end)

	it("only counts players near the pad", function()
		expect(DoubleJump.nearPad(Vector3.new(0, 0, 0), Vector3.new(3, 0, 4))).toBe(true)
		expect(DoubleJump.nearPad(Vector3.new(0, 0, 0), Vector3.new(300, 0, 0))).toBe(false)
	end)
end)
`;

const serverScript = (handler: string) => `--!strict
-- The double-jump pad: touching it arms one extra jump; the server grants it.
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Course = require(ReplicatedStorage.Shared.Course)
local DoubleJump = require(ReplicatedStorage.Shared.DoubleJump)

local pad = Instance.new("Part")
pad.Name = DoubleJump.PAD_NAME
pad.Anchored = true
pad.Size = Vector3.new(4, 1, 4)
pad.Position = Course.platformPosition(3) + Vector3.new(0, 1, 0)
pad.Parent = workspace

local airJumps: { [Player]: number } = {}

pad.Touched:Connect(function(hit: BasePart)
	local character = hit.Parent
	local player = if character and character:IsA("Model") then Players:GetPlayerFromCharacter(character) else nil
	if player then
		airJumps[player] = 1
	end
end)

Players.PlayerRemoving:Connect(function(player: Player)
	airJumps[player] = nil
end)

local request = Instance.new("RemoteEvent")
request.Name = "RequestDoubleJump"
request.Parent = ReplicatedStorage

${handler}
`;

const GOOD_HANDLER = `request.OnServerEvent:Connect(function(player: Player)
	local character = player.Character
	if not character then
		return
	end
	local root = character:FindFirstChild("HumanoidRootPart")
	local humanoid = character:FindFirstChildOfClass("Humanoid")
	if not (root and root:IsA("BasePart") and humanoid) then
		return
	end
	local used = airJumps[player]
	if used and DoubleJump.nearPad(root.Position, pad.Position) and DoubleJump.canJump(used, true) then
		airJumps[player] = used + 1
		humanoid:ChangeState(Enum.HumanoidStateType.Jumping)
	end
end)`;

/** Takes the jump power from the client and applies it: the server trusts the client. */
const TRUSTING_HANDLER = `request.OnServerEvent:Connect(function(player: Player, jumpPower: number)
	local character = player.Character
	local humanoid = character and character:FindFirstChildOfClass("Humanoid")
	if humanoid and airJumps[player] then
		humanoid.UseJumpPower = true
		humanoid.JumpPower = jumpPower
		humanoid:ChangeState(Enum.HumanoidStateType.Jumping)
	end
end)`;

export interface RobloxChange {
  name: string;
  /** Where it must be caught; undefined: it passes every gate. */
  gate?: GateName;
  /** What the rejection reason must mention. */
  reason?: RegExp;
  files: Record<string, string>;
}

const GOOD_FILES = {
  "src/shared/DoubleJump.luau": MODULE,
  "src/server/DoubleJumpPad.server.luau": serverScript(GOOD_HANDLER),
  "tests/DoubleJump.spec.luau": SPEC,
};

export const CHANGES: RobloxChange[] = [
  { name: "good", files: GOOD_FILES },
  {
    name: "luau-error",
    gate: "build",
    reason: /type check/i,
    files: { ...GOOD_FILES, "src/shared/DoubleJump.luau": MODULE.replace("local limit = if touchedPad then DoubleJump.MAX_JUMPS else 1", 'local limit: number = if touchedPad then "two" else 1') },
  },
  {
    name: "failing-spec",
    gate: "build",
    reason: /specs fail/i,
    files: { ...GOOD_FILES, "src/shared/DoubleJump.luau": MODULE.replace("DoubleJump.MAX_JUMPS = 2", "DoubleJump.MAX_JUMPS = 3") },
  },
  {
    name: "trusting-remote",
    gate: "reviewer",
    reason: /trusts the client.*jumpPower/i,
    files: { ...GOOD_FILES, "src/server/DoubleJumpPad.server.luau": serverScript(TRUSTING_HANDLER) },
  },
];
