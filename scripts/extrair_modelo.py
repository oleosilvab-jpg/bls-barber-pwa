"""Gera supabase/functions/_shared/modelo-gestao.json a partir do "Modelo de gestão BLS" (.xlsx).

Mantém títulos, cabeçalhos e fórmulas do modelo. Linhas de exemplo das abas de lançamento saem
(a planilha nasce vazia e é preenchida pela sincronização). Os intervalos fixos ($204, $104) viram
intervalos abertos para a planilha crescer sem perder o cálculo.
Uso: python3 -I scripts/extrair_modelo.py caminho/modelo.xlsx
"""
import json, re, sys, datetime
import openpyxl

# Abas cujas linhas a partir da 5 são registros (escritos pela sincronização, por ID)
DADOS = {'Diário', 'Agenda', 'Clientes', 'Despesas', 'Pacotes', 'Estoque', 'Caixa', 'A receber', 'Comissões', 'Dias do mês', 'Metas e Projeções'}
ORDEM = ['Leia-me', 'Agenda', 'Comanda', 'Diário', 'Clientes', 'Entradas', 'A receber', 'Caixa', 'Despesas', 'Pacotes', 'Estoque',
         'Config', 'Comissões', 'Resumo', 'Dashboard', 'Dias do mês', 'Metas e Projeções', 'Base']

def abre(f):
    if not isinstance(f, str) or not f.startswith('='):
        return f
    return re.sub(r'(\$[A-Z]+)\$(204|104)\b', r'\1', f)

def val(v):
    if isinstance(v, datetime.datetime):
        return v.date().isoformat()
    if isinstance(v, datetime.time):
        return v.strftime('%H:%M')
    return abre(v)

wb = openpyxl.load_workbook(sys.argv[1])
out = {'fonte': 'Modelo de gestão BLS (.xlsx)', 'abas': []}
for nome in ORDEM:
    ws = wb[nome]
    aba = {'nome': nome, 'celulas': {}, 'linha5': {}, 'validacoes': []}
    for row in ws.iter_rows():
        for c in row:
            if c.value is None:
                continue
            if nome in DADOS and c.row >= 5:
                if c.row == 5 and isinstance(c.value, str) and c.value.startswith('='):
                    aba['linha5'][c.column_letter] = abre(c.value)
                continue
            if nome == 'Comanda' and c.row >= 5:
                aba['celulas'][c.coordinate] = val(c.value)
                continue
            aba['celulas'][c.coordinate] = val(c.value)
    for dv in ws.data_validations.dataValidation:
        aba['validacoes'].append({'intervalo': str(dv.sqref), 'lista': (dv.formula1 or '').strip('"').split(',')})
    aba['larguras'] = {k: round(v.width, 1) for k, v in ws.column_dimensions.items() if v.width}
    out['abas'].append(aba)
json.dump(out, sys.stdout, ensure_ascii=False, indent=1)
