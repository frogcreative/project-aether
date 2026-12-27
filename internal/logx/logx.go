// Package logx prints console logs and keeps a bounded error history.
package logx

import (
	"fmt"
	"sync"
	"time"
)

const maxErrors = 30

type Logger struct {
	mu     sync.Mutex
	errors []string
}

func (l *Logger) Info(format string, args ...any) {
	fmt.Printf("[AETHER] "+format+"\n", args...)
}

func (l *Logger) Error(format string, args ...any) {
	msg := fmt.Sprintf(format, args...)
	l.mu.Lock()
	l.errors = append(l.errors, time.Now().Format("15:04:05")+" "+msg)
	if len(l.errors) > maxErrors {
		l.errors = append([]string(nil), l.errors[len(l.errors)-maxErrors:]...)
	}
	l.mu.Unlock()
	fmt.Println("[AETHER][ERROR] " + msg)
}

func (l *Logger) Errors() []string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return append([]string(nil), l.errors...)
}
