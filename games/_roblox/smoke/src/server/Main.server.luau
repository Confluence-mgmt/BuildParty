--!strict
-- Server entry: spawn the pickup in the world.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Spawner = require(ReplicatedStorage.Shared.Spawner)

Spawner.spawn(workspace)
