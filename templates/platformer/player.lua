local Player = {}
Player.__index = Player

local SPEED, JUMP, GRAVITY = 280, 620, 1700

function Player.new(x, y)
  return setmetatable({ x = x, y = y, w = 34, h = 44, vx = 0, vy = 0, ground = false, face = 1 }, Player)
end

local function overlap(a, b)
  return a.x < b.x + b.w and b.x < a.x + a.w and a.y < b.y + b.h and b.y < a.y + a.h
end

function Player:update(dt, solids)
  local dir = 0
  if love.keyboard.isDown("left", "a") then dir = dir - 1 end
  if love.keyboard.isDown("right", "d") then dir = dir + 1 end
  if dir ~= 0 then self.face = dir end
  self.vx = self.vx + (dir * SPEED - self.vx) * math.min(1, dt * 12)
  self.vy = self.vy + GRAVITY * dt

  -- оси по очереди: так игрок не застревает в углах
  self.x = self.x + self.vx * dt
  for _, s in ipairs(solids) do
    if overlap(self, s) then
      self.x = self.vx > 0 and s.x - self.w or s.x + s.w
      self.vx = 0
    end
  end
  self.y = self.y + self.vy * dt
  self.ground = false
  for _, s in ipairs(solids) do
    if overlap(self, s) then
      if self.vy > 0 then
        self.y, self.ground = s.y - self.h, true
      else
        self.y = s.y + s.h
      end
      self.vy = 0
    end
  end
end

function Player:jump()
  if self.ground then self.vy = -JUMP end
end

function Player:draw()
  love.graphics.setColor(1, 0.36, 0.66)
  love.graphics.rectangle("fill", self.x, self.y, self.w, self.h, 10)
  love.graphics.setColor(1, 1, 1)
  local eye = self.x + self.w / 2 + self.face * 7
  love.graphics.circle("fill", eye - 6, self.y + 15, 4.5)
  love.graphics.circle("fill", eye + 6, self.y + 15, 4.5)
end

return Player
