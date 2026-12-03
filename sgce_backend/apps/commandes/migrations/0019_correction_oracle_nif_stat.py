"""Corrige l'unicité NIF/STAT des clients pour Oracle.

Contexte
--------
La migration 0017 déclarait une contrainte unique conditionnelle
``(organisme, nif_stat)``. Oracle ne gère pas les index partiels : la
condition était ignorée et l'index devenait inconditionnel. Comme Oracle
n'ignore pas les NULL dans un index composite, deux clients sans NIF dans
le même organisme provoquaient ``ORA-00001``.

Correction
----------
La contrainte est remplacée par un index unique fonctionnel. Les deux
expressions de l'index valent NULL lorsque ``nif_stat`` est NULL ; la clé
est alors entièrement NULL, Oracle ne l'indexe pas, et plusieurs clients
sans NIF peuvent coexister dans un organisme. Dès qu'un NIF est renseigné,
l'index porte sur ``(organisme_id, nif_stat)`` et conserve l'unicité par
organisme.

Réversibilité
-------------
Le retour arrière recrée l'ancienne contrainte ``(organisme, nif_stat)``.
Cette opération est impossible si plusieurs clients sans NIF existent dans
un même organisme : ``verifier_reversibilite`` détecte ce cas AVANT toute
modification de schéma et lève une erreur explicite. Aucun client n'est
supprimé ni modifié automatiquement.
"""

from django.db import migrations, models
from django.db.models import Count, Q


def verifier_reversibilite(apps, schema_editor):
    """Refuse un retour arrière qui violerait l'ancienne contrainte.

    Appelée uniquement lors de l'inversion de la migration, avant que
    l'index fonctionnel ne soit supprimé. Les valeurs vides comptent comme
    NULL : c'est la représentation qu'utilisera l'ancienne contrainte.
    """
    Client = apps.get_model("commandes", "Client")
    conflits = list(
        Client.objects.filter(Q(nif_stat__isnull=True) | Q(nif_stat=""))
        .values("organisme_id")
        .annotate(total=Count("pk"))
        .filter(total__gt=1)
        .order_by("organisme_id")
    )
    if conflits:
        details = ", ".join(
            f"organisme {ligne['organisme_id']} ({ligne['total']} clients)"
            for ligne in conflits
        )
        raise RuntimeError(
            "Retour arrière impossible : plusieurs clients sans NIF/STAT "
            "existent dans un même organisme et l'ancienne contrainte "
            "(organisme, nif_stat) les refuserait. Clients concernés : "
            f"{details}. Aucune donnée n'a été supprimée ; traitez ces "
            "clients avant de revenir à la migration 0018."
        )


class Migration(migrations.Migration):

    dependencies = [
        ("commandes", "0018_nif_stat_null_portability"),
    ]

    operations = [
        migrations.RemoveConstraint(
            model_name="client",
            name="uniq_client_nif_par_organisme",
        ),
        migrations.AddConstraint(
            model_name="client",
            constraint=models.UniqueConstraint(
                models.Case(
                    models.When(nif_stat__isnull=True, then=models.Value(None)),
                    default=models.F("organisme_id"),
                    output_field=models.IntegerField(),
                ),
                models.Case(
                    models.When(nif_stat__isnull=True, then=models.Value(None)),
                    default=models.F("nif_stat"),
                    output_field=models.CharField(max_length=30),
                ),
                name="uniq_client_nif_par_organisme",
            ),
        ),
        migrations.RunPython(
            migrations.RunPython.noop,
            verifier_reversibilite,
        ),
    ]
