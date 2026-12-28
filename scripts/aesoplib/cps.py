"""CPS pictures of CHARGEN/, written from CHGEN.EXE: loader 0x202d3, methods 0x20415, runs 0x2341a, LCW 0x2331a.
Layout: docs/aesop-formats.md section 4."""
import struct

HEADER = 10
WIDTH, HEIGHT = 320, 200


def decompress_lcw(src: bytes, dest_size: int) -> bytearray:
    """LCW ("format 80"). Stops at the end code or after `dest_size` bytes."""
    out, p = bytearray(), 0

    def copy(start, n):
        if not 0 <= start < len(out):
            raise ValueError('LCW: copy from outside the output')
        for i in range(start, start + min(n, dest_size - len(out))):
            out.append(out[i])                  # may read what it has just written

    try:
        while len(out) < dest_size:
            c = src[p]
            p += 1
            if c < 0x80:
                copy(len(out) - ((c & 15) << 8 | src[p]), (c >> 4) + 3)
                p += 1
            elif c == 0x80:
                break
            elif c < 0xc0:
                n = min(c & 0x3f, dest_size - len(out))
                if p + n > len(src):
                    raise ValueError('LCW: cut short')
                out += src[p:p + n]
                p += n
            elif c == 0xfe:
                n = src[p] | src[p + 1] << 8
                out += bytes([src[p + 2]]) * min(n, dest_size - len(out))
                p += 3
            else:
                n = (c & 0x3f) + 3
                if c == 0xff:
                    n = src[p] | src[p + 1] << 8
                    p += 2
                copy(src[p] | src[p + 1] << 8, n)
                p += 2
    except IndexError:
        raise ValueError('LCW: cut short') from None
    return out


def _runs(src, dest_size):
    """method 3: 1..127 pixels as they are, a negative count or 0 and a 16-bit count (high byte first) of one pixel"""
    out, p = bytearray(), 0
    try:
        while len(out) < dest_size:
            n = src[p]
            p += 1
            if 0 < n < 0x80:
                if p + n > len(src):
                    raise ValueError('CPS: cut short')
                out += src[p:p + n]
                p += n
                continue
            if n:
                n = 0x100 - n
            else:
                n = src[p] << 8 | src[p + 1]
                p += 2
            if not n:
                raise ValueError('CPS: empty run')
            out += bytes([src[p]]) * n
            p += 1
    except IndexError:
        raise ValueError('CPS: cut short') from None
    return out


def load_cps(path_or_bytes) -> dict:
    """`file_size` is the file's own first word (the bytes behind it); `palette` is b'' where there is none."""
    if isinstance(path_or_bytes, (bytes, bytearray, memoryview)):
        data = bytes(path_or_bytes)
    else:
        with open(path_or_bytes, 'rb') as f:
            data = f.read()
    if len(data) < HEADER:
        raise ValueError('CPS: too short')
    file_size, method, size, palette_size = struct.unpack_from('<HHIH', data)
    body = data[HEADER + palette_size:]
    if len(data) < HEADER + palette_size or file_size != len(data) - 2:
        raise ValueError('CPS: bad size')
    if method == 0:
        pixels = bytearray(body[:size])
    elif method == 3:
        pixels = _runs(body, size)
    elif method == 4:
        pixels = decompress_lcw(body, size)
    else:
        raise ValueError(f'CPS: unknown method {method}')
    if len(pixels) != size or size != WIDTH * HEIGHT:
        raise ValueError('CPS: wrong picture size')
    return {'file_size': file_size, 'compression': method, 'uncompressed_size': size,
            'palette': data[HEADER:HEADER + palette_size], 'pixels': pixels, 'width': WIDTH, 'height': HEIGHT}
