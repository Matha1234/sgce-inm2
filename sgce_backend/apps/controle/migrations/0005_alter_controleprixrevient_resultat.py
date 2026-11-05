# Générée par Django 5.2.15 le 2026-11-04, justifiée par le module 4 (Q9).
#
# Seul le LIBELLE des choices de `resultat` change (la qualification porte
# désormais sur la marge cible et non sur la fourchette RG36). Les codes
# stockés — SOUS_MARGE / DANS_LA_NORME / SUR_MARGE —, le type de colonne et sa
# longueur restent identiques : `manage.py sqlmigrate controle 0005` ne produit
# AUCUN ordre SQL sur Oracle 23ai (sortie « (no-op) »). Aucune ligne existante
# n'est lue, réécrite ni déplacée, et la migration n'est pas appliquée ici : elle
# attend la validation du client. Sans ce fichier, `makemigrations --check`
# échouerait et masquerait une vraie divergence de schéma future.

from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('controle', '0004_controleprixrevient_marge_reelle_and_more'),
    ]

    operations = [
        migrations.AlterField(
            model_name='controleprixrevient',
            name='resultat',
            field=models.CharField(choices=[('SOUS_MARGE', 'Sous la marge cible'), ('DANS_LA_NORME', 'Conforme à la marge cible'), ('SUR_MARGE', 'Au-dessus de la marge cible')], default='DANS_LA_NORME', editable=False, max_length=15),
        ),
    ]
