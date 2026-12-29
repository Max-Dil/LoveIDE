local Player = require("player")
local level = require("level")

local player, coins, score, camera, time

local function restart()
  player = Player.new(level.start.x, level.start.y)
  coins = level.coins()
  score, camera, time = 0, 0, 0
end

function love.load()
  love.graphics.setFont(love.graphics.newFont(20))
  restart()
end

function love.update(dt)
  dt = math.min(dt, 1 / 30) -- после подвисания игрок не провалится сквозь пол
  time = time + dt
  player:update(dt, level.solids)

  for i = #coins, 1, -1 do
    local c = coins[i]
    if (c.x - player.x - player.w / 2) ^ 2 + (c.y - player.y - player.h / 2) ^ 2 < 900 then
      table.remove(coins, i)
      score = score + 1
    end
  end
  if player.y > 900 then restart() end

  local target = player.x - love.graphics.getWidth() * 0.4
  camera = camera + (math.max(0, target) - camera) * math.min(1, dt * 6)
end

function love.keypressed(key)
  if key == "space" or key == "up" or key == "w" then player:jump() end
  if key == "r" then restart() end
end

function love.draw()
  local w, h = love.graphics.getDimensions()
  love.graphics.clear(0.09, 0.06, 0.2)

  -- далёкие холмы двигаются медленнее камеры
  for layer = 1, 3 do
    love.graphics.setColor(0.16 + layer * 0.05, 0.12, 0.32 + layer * 0.06)
    for i = -1, 12 do
      love.graphics.circle("fill", i * 260 - (camera * 0.15 * layer) % 260, h + 60 - layer * 10, 260 - layer * 40)
    end
  end

  love.graphics.push()
  love.graphics.translate(-camera, h - 540)
  for _, s in ipairs(level.solids) do
    love.graphics.setColor(0.42, 0.3, 0.86)
    love.graphics.rectangle("fill", s.x, s.y, s.w, s.h, 8)
    love.graphics.setColor(0.24, 0.76, 1)
    love.graphics.rectangle("fill", s.x, s.y, s.w, 6, 3)
  end
  for i, c in ipairs(coins) do
    love.graphics.setColor(1, 0.82, 0.4)
    love.graphics.circle("fill", c.x, c.y + math.sin(time * 4 + i) * 4, 10)
  end
  player:draw()
  love.graphics.pop()

  love.graphics.setColor(1, 1, 1)
  love.graphics.print("Монеты: " .. score .. " из " .. score + #coins, 20, 16)
  if #coins == 0 then love.graphics.printf("Победа! R — ещё раз", 0, h / 3, w, "center") end
end
