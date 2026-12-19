"""Gera a planilha modelo da importação (public/modelos/modelo-importacao-bls.xlsx).
Rodar: python3 scripts/gerar_modelo_importacao.py"""
import sys
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.worksheet.datavalidation import DataValidation

OUT = sys.argv[1] if len(sys.argv) > 1 else 'public/modelos/modelo-importacao-bls.xlsx'
GOLD = PatternFill('solid', fgColor='C9A227')
HEAD = Font(bold=True, color='111111')
wb = Workbook()

guia = wb.active
guia.title = 'Como preencher'
linhas = [
    ('Planilha modelo BLS Barber: traga seus dados do sistema antigo', True),
    ('', False),
    ('1. Preencha as abas Clientes, Serviços e Histórico. Pode deixar uma aba em branco se não tiver esses dados.', False),
    ('2. Mantenha a primeira linha (os títulos). As colunas com * são obrigatórias.', False),
    ('3. Uma linha por cliente, por serviço ou por atendimento/venda. Não precisa apagar nada além das linhas de exemplo abaixo.', False),
    ('4. No app: Minha Conta > Importar dados > Escolher arquivo. Ou envie este arquivo por e-mail para a equipe BLS.', False),
    ('', False),
    ('Clientes', True),
    ('Nome* | Telefone com DDD (é ele que evita cadastro repetido) | E-mail | Endereço | Número | Bairro | Cidade | Aniversário | Observações', False),
    ('Exemplo: João da Silva | (11) 98888-7777 | joao@email.com | Rua das Flores | 120 | Centro | São Paulo | 05/03/1990 | Prefere máquina 2', False),
    ('', False),
    ('Serviços', True),
    ('Serviço* | Preço* (ex.: 45,00) | Duração em minutos (ex.: 40; se vazio, fica 30)', False),
    ('Exemplo: Corte degradê | 45,00 | 40', False),
    ('', False),
    ('Histórico (faturamento dos meses anteriores)', True),
    ('Data* (dd/mm/aaaa) | Cliente | Telefone do cliente | Serviço | Profissional | Valor* | Forma de pagamento | Observações', False),
    ('Exemplo: 03/11/2026 | João da Silva | (11) 98888-7777 | Corte + barba | Leo | 70,00 | Pix |', False),
    ('O histórico fica guardado para relatórios e não ocupa horários da agenda.', False),
    ('', False),
    ('Já usa outro sistema? Exporte de lá os relatórios de clientes, serviços e vendas/atendimentos em Excel ou CSV', True),
    ('e importe direto no app: ele reconhece colunas como Cliente, Celular, Barbeiro, Valor total e Forma de pagamento.', False),
    ('Se o arquivo vier em .xls (Excel antigo), abra no Excel e salve como .xlsx antes de enviar.', False),
]
for i, (t, b) in enumerate(linhas, 1):
    c = guia.cell(row=i, column=1, value=t)
    c.font = Font(bold=b, size=14 if i == 1 else 11)
guia.column_dimensions['A'].width = 130

def aba(nome, cols):
    ws = wb.create_sheet(nome)
    for j, (titulo, largura) in enumerate(cols, 1):
        c = ws.cell(row=1, column=j, value=titulo)
        c.font, c.fill = HEAD, GOLD
        c.alignment = Alignment(vertical='center')
        ws.column_dimensions[c.column_letter].width = largura
    ws.freeze_panes = 'A2'
    ws.row_dimensions[1].height = 22
    return ws

aba('Clientes', [('Nome*', 30), ('Telefone', 18), ('E-mail', 28), ('Endereço', 30), ('Número', 9),
                 ('Bairro', 18), ('Cidade', 18), ('Aniversário', 13), ('Observações', 40)])
for r in range(2, 5001):
    aba_c = wb['Clientes']
    aba_c.cell(row=r, column=2).number_format = '@'
    aba_c.cell(row=r, column=8).number_format = 'dd/mm/yyyy'

sv = aba('Serviços', [('Serviço*', 32), ('Preço*', 12), ('Duração (min)', 15)])
for r in range(2, 501):
    sv.cell(row=r, column=2).number_format = '"R$" #,##0.00'

hs = aba('Histórico', [('Data*', 13), ('Cliente', 28), ('Telefone do cliente', 20), ('Serviço', 28), ('Profissional', 18),
                       ('Valor*', 12), ('Forma de pagamento', 20), ('Observações', 36)])
for r in range(2, 20001):
    hs.cell(row=r, column=1).number_format = 'dd/mm/yyyy'
    hs.cell(row=r, column=3).number_format = '@'
    hs.cell(row=r, column=6).number_format = '"R$" #,##0.00'
pag = DataValidation(type='list', formula1='"Dinheiro,Pix,Cartão de crédito,Cartão de débito,Pacote,Cortesia,Outro"', allow_blank=True,
                     showErrorMessage=False)
hs.add_data_validation(pag)
pag.add('G2:G20000')

wb.save(OUT)
print('ok', OUT)
