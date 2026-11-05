# Correcte les fins de lignes de tableaux mal parenthesees dans _gen_doc_sgce.py
import io, re

CHEMIN = r"k:\STAGE M2 IMPRIMERIE NATIONNALE\ProjetINM\sgce-inm2\Doc\_gen_doc_sgce.py"

with io.open(CHEMIN, "r", encoding="utf-8") as f:
    src = f.read()

# Une ligne de tableau doit finir par `],` et non `]),`
fixe, n = re.subn(r"\]\),(?=\s*$)", "],", src, flags=re.M)

with io.open(CHEMIN, "w", encoding="utf-8") as f:
    f.write(fixe)

print("lignes corrigees : %d" % n)

# Verification de compilation immediates
try:
    compile(fixe, CHEMIN, "exec")
    print("SYNTAXE OK")
except SyntaxError as e:
    print("SYNTAXE ERREUR ligne %s : %s" % (e.lineno, e.msg))
