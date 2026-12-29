-- Сохрани effect.glsl, пока игра запущена: картинка обновится сама.
local shader, message, changed, time = nil, nil, 0, 0

local function load_shader()
  local ok, result = pcall(love.graphics.newShader, "effect.glsl")
  if ok then
    shader, message = result, nil
  else
    message = result
  end
  changed = love.filesystem.getInfo("effect.glsl").modtime
end

function love.load()
  love.graphics.setFont(love.graphics.newFont(16))
  load_shader()
end

function love.update(dt)
  time = time + dt
  local info = love.filesystem.getInfo("effect.glsl")
  if info and info.modtime ~= changed then load_shader() end
end

function love.draw()
  local w, h = love.graphics.getDimensions()
  if shader then
    -- неиспользованные переменные видеодрайвер выбрасывает, поэтому сначала проверяем
    if shader:hasUniform("time") then shader:send("time", time) end
    if shader:hasUniform("size") then shader:send("size", { w, h }) end
    love.graphics.setShader(shader)
    love.graphics.rectangle("fill", 0, 0, w, h)
    love.graphics.setShader()
  end
  if message then love.graphics.printf(message, 20, 20, w - 40) end
end
