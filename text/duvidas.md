# Dúvidas de tradução e leitura

O japonês de cada caixa está em `text/ja.json` (fora do git); aqui só o endereço.

## Japonês ambíguo ou decisão a confirmar
| Caixa | Dúvida | Escolha atual |
|---|---|---|
| 19:5C15 | o avô começa a dizer um adjetivo pouco elogioso sobre a menina e se corrige | "assustad... er, animada" |
| 61:6919, 61:692F | o verbo indica que o Foco "saiu/se soltou" do monstro | "Sumiu com o choque do ataque" |
| 61:7ACC | frase cortada do vilão moribundo, com uma palavra que parece "maquiagem" (ou "make" em inglês) | "São Pedras... de maquiagem..." (leitura fraca) |
| 61:7934 em diante | roteiro do "anime" (herói e vilão); quem diz cada linha não aparece | sem nome de falante |
| 61:6884, 61:6DF5 | redução de dano em 1 ponto | "reduzir em 1P" / "só passa 1P a menos" |
| 61:773F, 61:5B8B | caixas coladas a uma tabela de ponteiros; texto conferido, origem da chamada não | traduzidas |
| 15:5CE0 | o gerente comenta a imaginação de alguém ("está certa, eu acho") | literal, referido à Kumi |
| 16:5C4F | quem "começa a se apresentar" não aparece na caixa | "ele" (supõe homem) |
| 5A:7BF1 | adjetivo do kotatsu escrito em kana: "de luxo" ou "estilo móvel" | "de luxo" (o mais provável é "estilo móvel": rever) |
| 54:6120 | o programa que a mãe assiste não é especificado | "novela" |
| 16:5665 e afins | byte extra antes do nome em algumas caixas (cabeçalho?) | ignorado |

## Nomes próprios sem grafia latina confirmada
Valtel, Manatot, Takokke, Yanbaru, Bomzo, Bomnosuke, Polygoma, Derodero, Deroringa, Maruhigeya, e os ainda
não decididos (adversário que se desculpa; carta com nome de miado). A ROM não traz a grafia em alfabeto latino
desses nomes; confirmar antes de fechar.

## Glifos
- Códigos sem caractere conhecido: F1, F2, F4–F7, EB, EC (ícones ou palavras gráficas). Nenhuma caixa
  traduzida até agora depende deles.
- F8–FC no banco 61 = as 5 letras do nome do jogador (conferido em execução). FD não visto.
- `39` repetido 5 vezes = nome do jogador; `24`/`25`/`26` = texto inserido (`{A}`, `{B}`, `{C}`).
  O nome é romanizado a partir do kana (Hepburn simplificado); combinações raras podem sair estranhas.
- A leitura dos katakana na faixa D0–E7 é inferida pela ordem do gojūon (conferida em palavras reais).
