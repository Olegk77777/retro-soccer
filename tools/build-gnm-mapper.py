"""Упаковывает Google OpenXR Expression Mapper v4.0 для предпросмотра.
Вход — model.tflite. Инструменты сборки — NumPy и ai-edge-litert.
В игре этот файл и среда Python не нужны.
"""
from hashlib import sha256
from pathlib import Path
import sys

import numpy as np
from ai_edge_litert.interpreter import Interpreter

SOURCE = '3ad858ea7c74dc6f01af3a76f442717d99de555d19616254a2271d0b5df97ea1'


def pack(file):
    raw = file.read_bytes()
    if sha256(raw).hexdigest() != SOURCE:
        raise ValueError('Проверь версию gnm_head_pca_to_openxr v4_0')
    net = Interpreter(model_content=raw)
    net.allocate_tensors()
    tensor = net.get_tensor
    # В первой паре линейных слоёв нет промежуточной активации.
    # Перемножаем их один раз при экспорте. Далее записываем слои
    # век и бровей, нижней части лица и отдельно языка.
    arrays = [tensor(12).astype('d') @ tensor(13), tensor(6), tensor(32), tensor(31)]
    arrays.extend(tensor(i) for i in (11,5,30,29,10,4,9,3,28,27,8,2,26,25,7,1,24,23,
                                      20,39,19,40,18,41,17,42))
    out = Path(__file__).resolve().parents[1] / 'models' / 'gnm-mapper.bin'
    out.write_bytes(b''.join(x.astype('<f4').tobytes() for x in arrays))
    print(out.name, out.stat().st_size)


if __name__ == '__main__':
    if len(sys.argv)!=2:
        sys.exit('Укажите путь к model.tflite')
    try:
        pack(Path(sys.argv[1]))
    except (OSError, ValueError, RuntimeError) as error:
        sys.exit(f'Не удалось упаковать преобразователь. {error}')
