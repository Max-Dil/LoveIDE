function love.load()
  love.graphics.setFont(love.graphics.newFont(28))
end

function love.update(dt)
end

function love.draw()
  local w, h = love.graphics.getDimensions()
  love.graphics.printf("Привет, LÖVE!", 0, h / 2 - 20, w, "center")
end
