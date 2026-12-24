CXX      := g++
CXXFLAGS := -O2 -std=c++17 -Wall -Wextra
SDL_GL   := $(shell pkg-config --cflags --libs sdl2 gl freetype2) -ldl

.PHONY: all test clean run

all: chess128d test_engine

chess128d: main.cpp engine128.hpp meshes.hpp settings.hpp text_gl.hpp gl_loader.hpp
	$(CXX) $(CXXFLAGS) main.cpp $(SDL_GL) -o chess128d

test_engine: test_engine.cpp engine128.hpp
	$(CXX) $(CXXFLAGS) test_engine.cpp -o test_engine

test: test_engine
	./test_engine

run: chess128d
	./chess128d

clean:
	rm -f chess128d test_engine
