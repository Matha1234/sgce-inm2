from datetime import timedelta

from django.contrib.auth.models import AbstractUser
from django.db import models
from django.utils import timezone


class Utilisateur(AbstractUser):
    """
    Modele utilisateur personnalise de la plateforme GCFCR.
    Ajoute un champ 'role' a choix fixes par rapport a AbstractUser.
    Correspond a la table 'utilisateurs' documentee dans
    docs/schema/01_schema_utilisateurs.sql

    Champs herites utiles : first_name, last_name, email, last_login, date_joined.
    """

    class Role(models.TextChoices):
        ADMIN = "ADMIN", "Administrateur"
        AGENT_SDO = "AGENT_SDO", "Agent SDO"
        CHEF_ATELIER = "CHEF_ATELIER", "Chef d'atelier"
        MAGASINIER = "MAGASINIER", "Magasinier"

    role = models.CharField(
        max_length=20,
        choices=Role.choices,
        default=Role.AGENT_SDO,
        help_text="Role unique de l'utilisateur (RG14 : un utilisateur = un seul role).",
    )
    photo = models.ImageField(
        upload_to="photos_profil/",
        null=True,
        blank=True,
        help_text="Photo de profil de l'utilisateur.",
    )
    telephone = models.CharField(
        max_length=30,
        blank=True,
        default="",
        help_text="Numero de telephone de l'utilisateur.",
    )
    derniere_activite = models.DateTimeField(
        null=True,
        blank=True,
        help_text=(
            "Horodatage de la dernière requête authentifiée de l'utilisateur, "
            "utilisé pour l'indicateur de présence « en ligne »."
        ),
    )

    # Durée pendant laquelle un utilisateur est considéré comme en ligne
    # après sa dernière activité (le frontend interroge l'API toutes les 30 s).
    FENETRE_EN_LIGNE = timedelta(minutes=5)

    class Meta:
        db_table = "utilisateurs"
        verbose_name = "Utilisateur"
        verbose_name_plural = "Utilisateurs"

    @property
    def est_en_ligne(self):
        """Vrai si le compte est actif et a eu une activité récente."""
        if not self.is_active or not self.derniere_activite:
            return False
        return timezone.now() - self.derniere_activite <= self.FENETRE_EN_LIGNE

    def __str__(self):
        return f"{self.get_full_name() or self.username} ({self.get_role_display()})"