# Reserva y portal · dirección visual
Se conserva la base clínica tranquila de Fase1, sin nueva identidad de marca.
Superficies operativas: 1) selección de fecha/zona y horarios; 2) perfil y consentimiento;
3) detalle/confirmación persistente; 4) listado y cambio/cancelación. Una acción principal por paso.
No se añaden fotografías ni decoración: el horario y su zona son la información protagonista.
Tokens heredados: fondo #f2f6f4, tinta #17332e, primario #135e50, panel #fbfdfc,
secundario #e2eeea. Sistema sans del dispositivo; escala 14/16/18/21/32/48, paso8px,
controles48px, separación24/32/48px. Paneles sin borde+radio.
Referencias de interacción: listas de citas NHS (estado antes de acción, texto llano)
y formularios GOV.UK (label persistente, errores inline y controles grandes), no copia de identidad.
Desviación: zona explícita en cada opción y esquema lateral de dos pasos, compacto en móvil.
Alternativas descartadas: hero fotográfico comercial y dashboard de tarjetas; ambas distraen
de elegir hora. Se mantiene el Button Radix y los tokens existentes.
Sin contactos/canales configurados, consultar es posible; confirmar queda cerrado.
La UI jamás afirma envío real; outbox programada no equivale a entrega.


## Revisión visual efectuada
Capturas reales 375/768/1440px y flujo autenticado375 revisadas. Debilidades detectadas:
1) foco de encabezado al montar hurtaba el primer Tab al enlace de salto; se limita al paso2.
2) acciones de consultar/continuar quedaban pegadas sin huecos; se añaden márgenes16px
y se compactan labels en móvil. Corrección adicional: tras cancelar, título nunca sigue
afirmando confirmación por un query param viejo. Se regeneran capturas tras los cambios.
El perfil largo admite scroll vertical, sin overflow horizontal. Errores inline con aria-live;
selección por radio/teclado y confirmación por controles reales verificadas.
