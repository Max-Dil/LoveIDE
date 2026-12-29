local player, bullets, enemies, sparks, score, spawn, over

local function restart()
  local w, h = love.graphics.getDimensions()
  player = { x = w / 2, y = h / 2, r = 16, hp = 3, reload = 0, safe = 0 }
  bullets, enemies = {}, {}
  score, spawn, over = 0, 0, false
end

function love.load()
  love.graphics.setFont(love.graphics.newFont(20))
  local dot = love.graphics.newCanvas(8, 8)
  love.graphics.setCanvas(dot)
  love.graphics.circle("fill", 4, 4, 4)
  love.graphics.setCanvas()
  sparks = love.graphics.newParticleSystem(dot, 600)
  sparks:setParticleLifetime(0.2, 0.7)
  sparks:setSpeed(60, 320)
  sparks:setSpread(math.pi * 2)
  sparks:setLinearDamping(3)
  sparks:setSizes(1.2, 0)
  sparks:setColors(1, 0.36, 0.66, 1, 0.24, 0.76, 1, 0)
  restart()
end

local function move(dt)
  local dx, dy = 0, 0
  if love.keyboard.isDown("a", "left") then dx = dx - 1 end
  if love.keyboard.isDown("d", "right") then dx = dx + 1 end
  if love.keyboard.isDown("w", "up") then dy = dy - 1 end
  if love.keyboard.isDown("s", "down") then dy = dy + 1 end
  local len = math.max(1, math.sqrt(dx * dx + dy * dy))
  local w, h = love.graphics.getDimensions()
  player.x = math.max(player.r, math.min(w - player.r, player.x + dx / len * 260 * dt))
  player.y = math.max(player.r, math.min(h - player.r, player.y + dy / len * 260 * dt))
end

local function shoot(dt)
  player.reload = player.reload - dt
  if love.mouse.isDown(1) and player.reload <= 0 then
    local mx, my = love.mouse.getPosition()
    local a = math.atan2(my - player.y, mx - player.x)
    bullets[#bullets + 1] = { x = player.x, y = player.y, vx = math.cos(a) * 640, vy = math.sin(a) * 640, life = 1.5 }
    player.reload = 0.14
  end
end

local function step_enemies(dt)
  spawn = spawn - dt
  if spawn <= 0 then
    local w, h = love.graphics.getDimensions()
    local a = love.math.random() * math.pi * 2
    enemies[#enemies + 1] = { x = w / 2 + math.cos(a) * w * 0.7, y = h / 2 + math.sin(a) * w * 0.7, r = 14 }
    spawn = math.max(0.25, 1.1 - score * 0.02)
  end
  for i = #enemies, 1, -1 do
    local e = enemies[i]
    local a = math.atan2(player.y - e.y, player.x - e.x)
    e.x, e.y = e.x + math.cos(a) * 120 * dt, e.y + math.sin(a) * 120 * dt
    for j = #bullets, 1, -1 do
      local b = bullets[j]
      if (b.x - e.x) ^ 2 + (b.y - e.y) ^ 2 < (e.r + 5) ^ 2 then
        table.remove(bullets, j)
        table.remove(enemies, i)
        sparks:setPosition(e.x, e.y)
        sparks:emit(40)
        score = score + 1
        break
      end
    end
    if player.safe <= 0 and (e.x - player.x) ^ 2 + (e.y - player.y) ^ 2 < (e.r + player.r) ^ 2 then
      player.hp, player.safe = player.hp - 1, 1.2
      over = player.hp <= 0
    end
  end
end

function love.update(dt)
  sparks:update(dt)
  if over then return end
  player.safe = player.safe - dt
  move(dt)
  shoot(dt)
  for i = #bullets, 1, -1 do
    local b = bullets[i]
    b.x, b.y, b.life = b.x + b.vx * dt, b.y + b.vy * dt, b.life - dt
    if b.life < 0 then table.remove(bullets, i) end
  end
  step_enemies(dt)
end

function love.keypressed(key)
  if key == "r" then restart() end
end

function love.draw()
  local w, h = love.graphics.getDimensions()
  love.graphics.clear(0.07, 0.05, 0.15)
  love.graphics.setColor(1, 1, 1, 0.05)
  for x = 0, w, 48 do love.graphics.line(x, 0, x, h) end
  for y = 0, h, 48 do love.graphics.line(0, y, w, y) end

  love.graphics.setColor(1, 1, 1)
  love.graphics.draw(sparks)
  love.graphics.setColor(1, 0.82, 0.4)
  for _, b in ipairs(bullets) do love.graphics.circle("fill", b.x, b.y, 5) end
  love.graphics.setColor(1, 0.36, 0.66)
  for _, e in ipairs(enemies) do love.graphics.circle("fill", e.x, e.y, e.r) end
  if player.safe <= 0 or math.floor(player.safe * 12) % 2 == 0 then
    love.graphics.setColor(0.24, 0.76, 1)
    love.graphics.circle("fill", player.x, player.y, player.r)
  end

  love.graphics.setColor(1, 1, 1)
  love.graphics.print("Счёт: " .. score .. "   Жизни: " .. player.hp, 20, 16)
  local text = over and "Конец игры. R — ещё раз" or score == 0 and "WASD — ходить, мышь — стрелять" or ""
  love.graphics.printf(text, 0, h * 0.3, w, "center")
end
