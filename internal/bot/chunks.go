package bot

import (
	"bytes"
	"math"

	"github.com/sandertv/gophertunnel/minecraft/protocol"
	"github.com/sandertv/gophertunnel/minecraft/protocol/packet"

	"github.com/frogcreative/project-aether/internal/world"
)

const (
	requestRadius = 6
	keepRadius    = 10 // columns further away are not stored, to bound memory
)

// sections returns the first section index and the section count of a dimension.
func sections(dimension int32) (int, int) {
	switch dimension {
	case 1:
		return 0, 8
	case 2:
		return 0, 16
	}
	return -4, 24
}

func (c *client) near(cx, cz int32) bool {
	p := c.world.Position()
	dx := int(cx) - int(math.Floor(float64(p.X)))>>4
	dz := int(cz) - int(math.Floor(float64(p.Z)))>>4
	return max(dx, -dx) <= keepRadius && max(dz, -dz) <= keepRadius
}

func (c *client) chunkProblem(err error) {
	if !c.chunkWarn {
		c.chunkWarn = true
		c.log.Error("gagal membaca chunk: %v", err)
	}
}

func (c *client) onLevelChunk(p *packet.LevelChunk) error {
	cx, cz := p.Position[0], p.Position[1]
	if p.CacheEnabled || !c.near(cx, cz) {
		return nil
	}
	if c.chunks++; c.chunks%64 == 0 {
		c.world.Prune(keepRadius + 2)
	}
	first, count := sections(p.Dimension)
	if limit, request := p.SubChunkLimit.Value(); request {
		n := count
		if limit >= 0 && int(limit) < n {
			n = int(limit)
		}
		offsets := make([]protocol.SubChunkOffset, 0, n)
		for i := 0; i < count; i++ {
			if i < n {
				offsets = append(offsets, protocol.SubChunkOffset{0, int8(first + i), 0})
			} else {
				c.world.SetSubChunk(int(cx), first+i, int(cz), c.world.AirSubChunk())
			}
		}
		return c.conn.WritePacket(&packet.SubChunkRequest{
			Dimension: p.Dimension, Position: protocol.SubChunkPos{cx, 0, cz}, Offsets: offsets,
		})
	}
	r := bytes.NewReader(p.RawPayload)
	for i := 0; i < int(p.SubChunkCount); i++ {
		y, sub, err := world.DecodeSubChunk(r)
		if err != nil {
			c.chunkProblem(err)
			return nil
		}
		sy := first + i
		if y != nil {
			sy = *y
		}
		if sub == nil {
			sub = c.world.AirSubChunk()
		}
		c.world.SetSubChunk(int(cx), sy, int(cz), sub)
	}
	for i := int(p.SubChunkCount); i < count; i++ {
		c.world.SetSubChunk(int(cx), first+i, int(cz), c.world.AirSubChunk())
	}
	return nil
}

func (c *client) onSubChunk(p *packet.SubChunk) {
	if p.CacheEnabled {
		return
	}
	for _, e := range p.SubChunkEntries {
		cx := int(p.Position[0]) + int(e.Offset[0])
		cy := int(p.Position[1]) + int(e.Offset[1])
		cz := int(p.Position[2]) + int(e.Offset[2])
		var sub *world.SubChunk
		switch e.Result {
		case protocol.SubChunkResultSuccessAllAir:
		case protocol.SubChunkResultSuccess:
			payload, ok := e.RawPayload.Value()
			if !ok {
				continue
			}
			var err error
			if _, sub, err = world.DecodeSubChunk(bytes.NewReader(payload)); err != nil {
				c.chunkProblem(err)
				continue
			}
		default:
			continue
		}
		if sub == nil {
			sub = c.world.AirSubChunk()
		}
		c.world.SetSubChunk(cx, cy, cz, sub)
	}
}
