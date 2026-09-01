"""Minimal read-only SafeTensors reader for a Windows policy-blocked runtime."""
import json
import struct
import numpy as np
import torch

_DTYPES = {
    'F64': np.float64, 'F32': np.float32, 'F16': np.float16,
    'I64': np.int64, 'I32': np.int32, 'I16': np.int16, 'I8': np.int8,
    'U8': np.uint8, 'BOOL': np.bool_,
}

def load_file(path, device='cpu'):
    with open(path, 'rb') as handle:
        header_length = struct.unpack('<Q', handle.read(8))[0]
        header = json.loads(handle.read(header_length))
        payload_start = 8 + header_length
        output = {}
        for name, spec in header.items():
            if name == '__metadata__':
                continue
            dtype = _DTYPES.get(spec['dtype'])
            if dtype is None:
                raise RuntimeError(f"Desteklenmeyen SafeTensors türü: {spec['dtype']}")
            start, end = spec['data_offsets']
            handle.seek(payload_start + start)
            array = np.frombuffer(handle.read(end - start), dtype=dtype).copy().reshape(spec['shape'])
            output[name] = torch.from_numpy(array).to(device)
        return output
