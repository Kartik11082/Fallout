FROM apache/airflow:3.4.0

USER root
RUN apt-get update && apt-get install -y --no-install-recommends openjdk-21-jre-headless && apt-get clean && rm -rf /var/lib/apt/lists/*
ENV JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64

USER airflow
# pyarrow writes the reference-series Silver Parquet (hmda/reference.py); same
# version as the dev group in pyproject.toml, so tests run what the DAG runs
RUN pip install --no-cache-dir "apache-airflow==${AIRFLOW_VERSION}" "pyspark==4.2.1" "pyarrow==26.0.1" pytest

# s3a: hadoop-aws must equal the Hadoop version bundled in pyspark (3.5.0),
# plus its two compile-scope dependencies from the hadoop-aws 3.5.0 POM
ARG HADOOP_AWS_VERSION=3.5.0
ARG AWS_SDK_VERSION=2.35.4
ARG ANALYTICS_ACCEL_VERSION=1.3.1
RUN JARS="$(python -c 'import pyspark, os; print(os.path.dirname(pyspark.__file__))')/jars" && M=https://repo1.maven.org/maven2 && curl -fsSL -o "$JARS/hadoop-aws-${HADOOP_AWS_VERSION}.jar" "$M/org/apache/hadoop/hadoop-aws/${HADOOP_AWS_VERSION}/hadoop-aws-${HADOOP_AWS_VERSION}.jar" && curl -fsSL -o "$JARS/bundle-${AWS_SDK_VERSION}.jar" "$M/software/amazon/awssdk/bundle/${AWS_SDK_VERSION}/bundle-${AWS_SDK_VERSION}.jar" && curl -fsSL -o "$JARS/analyticsaccelerator-s3-${ANALYTICS_ACCEL_VERSION}.jar" "$M/software/amazon/s3/analyticsaccelerator/analyticsaccelerator-s3/${ANALYTICS_ACCEL_VERSION}/analyticsaccelerator-s3-${ANALYTICS_ACCEL_VERSION}.jar"

# The hardened base image has no `which`, so ca-certificates-java's script
# decides "No JRE found" and never creates /etc/ssl/certs/java/cacerts.
# Provide a throwaway `which`, rebuild the Java truststore, then remove it.
USER root
RUN printf '#!/bin/sh\ncommand -v "$@"\n' > /usr/local/bin/which \
    && chmod +x /usr/local/bin/which \
    && update-ca-certificates -f \
    && rm /usr/local/bin/which \
    && test -s /etc/ssl/certs/java/cacerts

# dbt gets its own venv so its pinned libraries can't clash with Airflow's.
# /opt is owned by root: root creates the folder and hands it to airflow
# (group 0, the same as `user: 50000:0` in docker-compose.yaml).
USER root
RUN mkdir /opt/dbt-venv && chown airflow:0 /opt/dbt-venv
USER airflow
# Python 3.12, not the image's 3.13: dbt-athena 1.11.2 pins mmh3<4.2.0, which
# has no 3.13 wheel, and this image has no C compiler to build one.
# uv (shipped in the image) downloads a standalone 3.12 for this venv only.
RUN uv venv --python 3.12 /opt/dbt-venv \
    && uv pip install --python /opt/dbt-venv/bin/python --no-cache dbt-core==1.12.7 dbt-athena==1.11.2
