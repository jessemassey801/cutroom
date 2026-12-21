import hashlib
from pathlib import Path
from urllib.request import urlretrieve
from faster_whisper.utils import download_model

if __name__ == '__main__':
    for name in ('small', 'small.en'):
        download_model(name)
    model = Path(__file__).with_name('rvm_mobilenetv3_fp32.onnx')
    if not model.exists():
        tmp = model.with_suffix('.onnx.part')
        urlretrieve('https://github.com/PeterL1n/RobustVideoMatting/releases/download/v1.0.0/' + model.name, tmp)
        if hashlib.sha256(tmp.read_bytes()).hexdigest() != '88d4531297118f595bf2fd60f6f566aec2e559393802d1f436c380f0cbbd2828':
            raise ValueError('Unexpected matting model checksum. Check the upstream release.')
        tmp.replace(model)
