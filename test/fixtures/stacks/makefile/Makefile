.PHONY: build dev test
build:
	cc -o app main.c
dev: build
	./app --port $(PORT)
test:
	./run-tests
