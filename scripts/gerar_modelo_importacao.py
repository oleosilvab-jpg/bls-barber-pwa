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
    ('1. Preencha as abas que tiver: Clientes, Serviços, Produtos, Agendamentos, Histórico e Pacotes. Aba em branco é ignorada.', False),
    ('2. Mantenha a primeira linha (os títulos). As colunas com * são obrigatórias.', False),
    ('3. Uma linha por cliente, por serviço ou por atendimento/venda. Não precisa apagar nada além das linhas de exemplo abaixo.', False),
    ('4. No app: Minha Conta > Importar dados > Escolher arquivo. Ou envie este arquivo por e-mail para a equipe BLS.', False),
    ('', False),
    ('Clientes', True),
    ('Nome* | Telefone com DDD (é ele que evita cadastro repetido) | E-mail | Endereço | Número | Bairro | Cidade | Aniversário | Pontos/ranking | Plano/assinatura | Observações', False),
    ('Exemplo: João da Silva | (11) 98888-7777 | joao@email.com | Rua das Flores | 120 | Centro | São Paulo | 05/03/1990 | 350 | Clube mensal até 10/01/2027 | Prefere máquina 2', False),
    ('', False),
    ('Serviços', True),
    ('Serviço* | Preço* (ex.: 45,00) | Duração em minutos (ex.: 40; se vazio, fica 30)', False),
    ('Exemplo: Corte degradê | 45,00 | 40', False),
    ('', False),
    ('Produtos', True),
    ('Produto* | Preço de venda* | Estoque atual', False),
    ('Exemplo: Pomada modeladora | 35,00 | 12', False),
    ('', False),
    ('Agendamentos (passados e futuros)', True),
    ('Data* | Hora* (14:30) | Cliente* | Telefone do cliente | Serviço | Profissional | Duração (min) | Situação | Valor | Forma de pagamento | Observações', False),
    ('Exemplo: 03/11/2026 | 14:30 | João da Silva | (11) 98888-7777 | Corte | Leo | 40 | Concluído | 45,00 | Pix |', False),
    ('Passados entram como concluídos (ou cancelados, se a Situação disser Cancelado/Faltou). Futuros entram confirmados na agenda.', False),
    ('', False),
    ('Histórico (faturamento dos meses anteriores)', True),
    ('Data* (dd/mm/aaaa) | Hora | Cliente | Telefone do cliente | Serviço | Profissional | Valor* | Forma de pagamento | Observações', False),
    ('Exemplo: 03/11/2026 | 14:30 | João da Silva | (11) 98888-7777 | Corte + barba | Leo | 70,00 | Pix |', False),
    ('Cada linha vira uma comanda finalizada na Gestão (Caixa, Resumo e relatórios). Não ocupa horários da agenda.', False),
    ('Se o faturamento já estiver na aba Agendamentos (com Valor), não repita aqui: marque no app que os atendimentos feitos contam como faturamento.', False),
    ('', False),
    ('Pacotes (créditos que o cliente ainda tem)', True),
    ('Cliente* | Telefone do cliente | Pacote | Créditos de cabelo restantes | Créditos de barba restantes | Valor pago | Data da compra | Profissional | Forma de pagamento', False),
    ('Exemplo: João da Silva | (11) 98888-7777 | Pacote 4 cortes | 2 | 0 | | 01/12/2026 | Leo | Pix', False),
    ('Se a venda do pacote já está no Histórico, deixe o Valor pago em branco para não contar duas vezes.', False),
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
                 ('Bairro', 18), ('Cidade', 18), ('Aniversário', 13), ('Pontos/ranking', 15), ('Plano/assinatura', 24), ('Observações', 40)])
aba_c = wb['Clientes']
for r in range(2, 5001):
    aba_c.cell(row=r, column=2).number_format = '@'
    aba_c.cell(row=r, column=8).number_format = 'dd/mm/yyyy'

sv = aba('Serviços', [('Serviço*', 32), ('Preço*', 12), ('Duração (min)', 15)])
for r in range(2, 501):
    sv.cell(row=r, column=2).number_format = '"R$" #,##0.00'

pr = aba('Produtos', [('Produto*', 32), ('Preço de venda*', 16), ('Estoque atual', 14)])
for r in range(2, 501):
    pr.cell(row=r, column=2).number_format = '"R$" #,##0.00'

FORMAS = '"Dinheiro,Pix,Cartão de crédito,Cartão de débito,Pacote,Cortesia,Outro"'
def formas(ws, rng):
    v = DataValidation(type='list', formula1=FORMAS, allow_blank=True, showErrorMessage=False)
    ws.add_data_validation(v); v.add(rng)

ag = aba('Agendamentos', [('Data*', 13), ('Hora*', 9), ('Cliente*', 28), ('Telefone do cliente', 20), ('Serviço', 26), ('Profissional', 18),
                          ('Duração (min)', 14), ('Situação', 14), ('Valor', 12), ('Forma de pagamento', 20), ('Observações', 30)])
for r in range(2, 5001):
    ag.cell(row=r, column=1).number_format = 'dd/mm/yyyy'
    ag.cell(row=r, column=2).number_format = 'hh:mm'
    ag.cell(row=r, column=4).number_format = '@'
    ag.cell(row=r, column=9).number_format = '"R$" #,##0.00'
sit = DataValidation(type='list', formula1='"Concluído,Confirmado,Cancelado,Faltou"', allow_blank=True, showErrorMessage=False)
ag.add_data_validation(sit); sit.add('H2:H5000')
formas(ag, 'J2:J5000')

hs = aba('Histórico', [('Data*', 13), ('Hora', 9), ('Cliente', 28), ('Telefone do cliente', 20), ('Serviço', 28), ('Profissional', 18),
                       ('Valor*', 12), ('Forma de pagamento', 20), ('Observações', 36)])
for r in range(2, 5001):
    hs.cell(row=r, column=1).number_format = 'dd/mm/yyyy'
    hs.cell(row=r, column=2).number_format = 'hh:mm'
    hs.cell(row=r, column=4).number_format = '@'
    hs.cell(row=r, column=7).number_format = '"R$" #,##0.00'
formas(hs, 'H2:H5000')

pc = aba('Pacotes', [('Cliente*', 28), ('Telefone do cliente', 20), ('Pacote', 24), ('Créditos de cabelo restantes', 26), ('Créditos de barba restantes', 26),
                     ('Valor pago', 12), ('Data da compra', 15), ('Profissional', 18), ('Forma de pagamento', 20)])
for r in range(2, 2001):
    pc.cell(row=r, column=2).number_format = '@'
    pc.cell(row=r, column=6).number_format = '"R$" #,##0.00'
    pc.cell(row=r, column=7).number_format = 'dd/mm/yyyy'
formas(pc, 'I2:I2000')

wb.save(OUT)
print('ok', OUT)
