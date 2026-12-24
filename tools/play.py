"""Lanca o Card Hero em janela ampliada (PyBoy). A ROM e copiada para ./rom na 1a execucao,
e o save da bateria (.ram) e o RTC ficam ao lado dela, na pasta do projeto.

Uso:  python play.py [caminho_da_rom] [escala]
Teclas (padrao do PyBoy): setas = direcional, A = A, S = B, Enter = Start, Backspace = Select,
Esc = sair (salva o jogo), D = debug, '+'/'-' = velocidade.
"""
import os, shutil, sys, glob
from pyboy import PyBoy

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
DEFAULT_DIR = os.path.expanduser(
    r'~\Downloads\Trade & Battle Card Hero (Japan) (Rev 1) (3DS Virtual Console) (SGB Enhanced) (GB Compatible)')

src = sys.argv[1] if len(sys.argv) > 1 else None
scale = int(sys.argv[2]) if len(sys.argv) > 2 else 5
dst_dir = os.path.join(ROOT, 'rom')
dst = os.path.join(dst_dir, 'cardhero.gbc')
if not os.path.exists(dst):
    if src is None:
        found = glob.glob(os.path.join(DEFAULT_DIR, '*.gbc'))
        if not found:
            sys.exit('ROM nao encontrada: passe o caminho como argumento')
        src = found[0]
    os.makedirs(dst_dir, exist_ok=True)
    shutil.copyfile(src, dst)
    print('ROM copiada para', dst)

pb = PyBoy(dst, window=os.environ.get('CH_WINDOW', 'SDL2'), scale=scale, sound_emulated=True)
try:
    while pb.tick():
        pass
finally:
    pb.stop(save=True)
